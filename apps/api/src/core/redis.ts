import { Redis } from "ioredis";
import { config } from "./config.js";
import { logger } from "./logger.js";

let client: Redis | null = null;
let warned = false;

function getClient(): Redis | null {
  if (!config.REDIS_URL) return null;
  if (client) return client;
  client = new Redis(config.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 1500,
    retryStrategy: (times) => (times > 5 ? null : Math.min(times * 200, 2000)),
  });
  client.on("error", (error) => {
    if (!warned) {
      warned = true;
      logger.warn("Redis unavailable; continuing without cache", { error: error.message });
    }
  });
  return client;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    const redis = getClient();
    if (!redis) return null;
    if (redis.status === "wait") await redis.connect();
    const value = await redis.get(key);
    return value ? (JSON.parse(value) as T) : null;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds = 30) {
  try {
    const redis = getClient();
    if (!redis) return;
    if (redis.status === "wait") await redis.connect();
    await redis.set(key, JSON.stringify(value), "EX", ttlSeconds);
  } catch {
    // Cache is an optimisation; the API remains correct without it.
  }
}

export async function rateLimit(key: string, limit: number, windowSeconds: number) {
  try {
    const redis = getClient();
    if (!redis) return { allowed: true, remaining: limit };
    if (redis.status === "wait") await redis.connect();
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, windowSeconds);
    return { allowed: count <= limit, remaining: Math.max(0, limit - count) };
  } catch {
    return { allowed: true, remaining: limit };
  }
}

export async function closeRedis() {
  if (client) {
    client.disconnect();
    client = null;
  }
}
