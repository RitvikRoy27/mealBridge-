import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { ConfigService } from '@nestjs/config';
import { Cache } from 'cache-manager';
import { createClient, RedisClientType } from '@redis/client';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: RedisClientType | null = null;

  constructor(
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    const url = this.resolveRedisUrl();
    if (!url) return;

    try {
      const client = createClient({
        url,
        socket: {
          connectTimeout: 2000,
          reconnectStrategy: (retries) => Math.min(retries * 200, 3000),
        },
      });
      client.on('error', (err) => {
        this.logger.warn(`Redis client error: ${err?.message || 'unknown'}`);
      });
      this.client = client as RedisClientType;
      await client.connect();
    } catch (err: any) {
      this.logger.warn(
        `Redis unavailable during startup; falling back to PostgreSQL (${err?.message || 'connection failed'})`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client?.isOpen) {
      try {
        await this.client.quit();
      } catch {
        this.client.disconnect();
      }
    }
  }

  private resolveRedisUrl(): string | null {
    if (!this.configService) return null;
    const explicitUrl = this.configService.get<string>('REDIS_URL');
    if (explicitUrl) return explicitUrl;

    const host = this.configService.get<string>('REDIS_HOST');
    if (!host) return null;

    const port = parseInt(
      this.configService.get<string>('REDIS_PORT') || '6379',
      10,
    );
    const username = this.configService.get<string>('REDIS_USERNAME');
    const password = this.configService.get<string>('REDIS_PASSWORD');
    const tls =
      (this.configService.get<string>('REDIS_TLS') || 'false') === 'true';

    const encodedUser = username ? encodeURIComponent(username) : '';
    const encodedPass = password ? encodeURIComponent(password) : '';
    const authSegment =
      encodedUser || encodedPass ? `${encodedUser}:${encodedPass}@` : '';

    return `${tls ? 'rediss' : 'redis'}://${authSegment}${host}:${port}`;
  }

  isRedisReady(): boolean {
    return Boolean(this.client?.isOpen && this.client?.isReady);
  }

  async getJson<T>(key: string): Promise<T | null> {
    try {
      if (this.isRedisReady() && this.client) {
        const raw = await this.client.get(key);
        if (typeof raw !== 'string' || !raw) return null;
        return JSON.parse(raw) as T;
      }
      if (typeof (this.cacheManager as any)?.get === 'function') {
        const cached = await this.cacheManager.get<string | T>(key);
        if (cached === undefined || cached === null) return null;
        if (typeof cached === 'string') {
          return JSON.parse(cached) as T;
        }
        return cached;
      }
    } catch (error: any) {
      this.logger.warn(
        `Redis cache read failed for key "${key}": ${error?.message || 'unknown error'}`,
      );
    }
    return null;
  }

  async setJson(key: string, value: unknown, ttlSeconds = 60): Promise<void> {
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    try {
      const serialized = JSON.stringify(value);
      if (this.isRedisReady() && this.client) {
        await this.client.set(key, serialized, { EX: safeTtl });
        return;
      }
      if (typeof (this.cacheManager as any)?.set === 'function') {
        await this.cacheManager.set(key, serialized, safeTtl * 1000);
      }
    } catch (error: any) {
      this.logger.warn(
        `Redis cache write failed for key "${key}": ${error?.message || 'unknown error'}`,
      );
    }
  }

  async getNamespaceVersion(
    namespaceKey = 'donations:cache:version',
  ): Promise<string> {
    try {
      if (this.isRedisReady() && this.client) {
        const current = await this.client.get(namespaceKey);
        return typeof current === 'string' && current ? current : '1';
      }
      if (typeof (this.cacheManager as any)?.get === 'function') {
        const current = await this.cacheManager.get<string | number>(
          namespaceKey,
        );
        return current ? String(current) : '1';
      }
    } catch (error: any) {
      this.logger.warn(
        `Redis namespace version read failed: ${error?.message || 'unknown error'}`,
      );
    }
    return '1';
  }

  async bumpNamespaceVersion(
    namespaceKey = 'donations:cache:version',
  ): Promise<void> {
    try {
      if (this.isRedisReady() && this.client) {
        await this.client.incr(namespaceKey);
        return;
      }
      if (
        typeof (this.cacheManager as any)?.get === 'function' &&
        typeof (this.cacheManager as any)?.set === 'function'
      ) {
        const prev = Number(
          (await this.cacheManager.get<string | number>(namespaceKey)) || 1,
        );
        const next = Number.isFinite(prev) ? prev + 1 : 2;
        await this.cacheManager.set(namespaceKey, String(next), 0);
      }
    } catch (error: any) {
      this.logger.warn(
        `Redis namespace bump failed: ${error?.message || 'unknown error'}`,
      );
    }
  }

  async deleteKeysByPattern(pattern: string): Promise<void> {
    try {
      if (this.isRedisReady() && this.client) {
        const keysToDelete: string[] = [];
        for await (const key of this.client.scanIterator({
          MATCH: pattern,
          COUNT: 100,
        })) {
          if (Array.isArray(key)) {
            keysToDelete.push(...key);
          } else if (typeof key === 'string') {
            keysToDelete.push(key);
          }
        }
        if (keysToDelete.length > 0) {
          for (let i = 0; i < keysToDelete.length; i += 500) {
            await this.client.del(keysToDelete.slice(i, i + 500));
          }
        }
        return;
      }

      const cache: any = this.cacheManager;
      const store = cache?.store || (cache?.stores && cache.stores[0]);
      if (store && typeof store.keys === 'function') {
        const keys = await store.keys(pattern);
        if (keys && keys.length > 0) {
          await Promise.all(
            keys.map((key: string) => this.cacheManager.del(key)),
          );
        }
      }
    } catch (error: any) {
      this.logger.warn(
        `Redis pattern invalidation failed for "${pattern}": ${error?.message || 'unknown error'}`,
      );
    }
  }

  async deleteKey(key: string): Promise<void> {
    try {
      if (this.isRedisReady() && this.client) {
        await this.client.del(key);
      }
      if (typeof (this.cacheManager as any)?.del === 'function') {
        await this.cacheManager.del(key);
      }
    } catch (error: any) {
      this.logger.warn(
        `Redis deleteKey failed for "${key}": ${error?.message || 'unknown error'}`,
      );
    }
  }
}
