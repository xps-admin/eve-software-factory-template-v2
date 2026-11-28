import { randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { exclusiveJson, readJson } from "./io.ts";

const NAME = /^[a-f0-9-]{36}\.json$/;
const lockSchema = z
  .object({
    pid: z.number().int().positive().max(2_147_483_647),
    token: z.string().uuid(),
  })
  .strict();
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") {
      return false;
    }
    throw new Error("OWNER_OPERATION_PROCESS_UNVERIFIED", { cause: error });
  }
};
const reclaim = (directory: string, isAlive: (pid: number) => boolean) => {
  const metadata = lstatSync(directory);
  if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
    throw new Error("OWNER_OPERATION_LOCK_UNVERIFIED");
  }
  const files = readdirSync(directory);
  const [file] = files;
  if (files.length !== 1 || !NAME.test(file)) {
    throw new Error("OWNER_OPERATION_LOCK_UNVERIFIED");
  }
  const path = join(directory, file);
  const previous = readJson(path, lockSchema, 4096);
  if (file !== `${previous.token}.json` || isAlive(previous.pid)) {
    throw new Error("OWNER_OPERATION_BUSY");
  }
  // Only the observed dead claimant's nonce is removed. A new nonempty directory survives a race.
  unlinkSync(path);
  rmdirSync(directory);
  try {
    mkdirSync(directory);
  } catch (error) {
    throw new Error("OWNER_OPERATION_BUSY", { cause: error });
  }
};
/** The mutex is recoverable; durable remote-write intents are never cleared by recovery. */
export const withStateLock = <T>(
  state: string,
  action: () => T,
  isAlive = alive
): T => {
  const directory = join(state, "operation.lock");
  try {
    mkdirSync(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      throw error;
    }
    reclaim(directory, isAlive);
  }
  const token = randomUUID();
  const path = join(directory, `${token}.json`);
  exclusiveJson(path, { pid: process.pid, token });
  try {
    return action();
  } finally {
    const current = readJson(path, lockSchema, 4096);
    if (current.token === token && current.pid === process.pid) {
      unlinkSync(path);
      rmdirSync(directory);
    }
  }
};
