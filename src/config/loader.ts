import { access, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve } from 'node:path';
import YAML from 'yaml';
import { ZodError } from 'zod';

import { cronCodexConfigSchema, type CronCodexConfig } from './schema.js';

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function formatZodError(error: ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
      return `${path}: ${issue.message}`;
    })
    .join('\n');
}

async function findConfigPath(configPath?: string): Promise<string | null> {
  if (configPath) {
    const resolvedPath = resolve(configPath);
    if (await fileExists(resolvedPath)) {
      return resolvedPath;
    }

    return null;
  }

  const yamlPath = resolve('croncodex.yaml');
  if (await fileExists(yamlPath)) {
    return yamlPath;
  }

  const ymlPath = resolve('croncodex.yml');
  if (await fileExists(ymlPath)) {
    return ymlPath;
  }

  return null;
}

export async function loadConfig(configPath?: string): Promise<CronCodexConfig> {
  const foundPath = await findConfigPath(configPath);

  if (!foundPath) {
    return cronCodexConfigSchema.parse({});
  }

  try {
    const content = await readFile(foundPath, 'utf8');
    const parsedYaml = YAML.parse(content);
    return cronCodexConfigSchema.parse(parsedYaml ?? {});
  } catch (error) {
    if (error instanceof ZodError) {
      throw new Error(
        `配置文件校验失败 (${foundPath}):\n${formatZodError(error)}`,
      );
    }

    if (error instanceof YAML.YAMLParseError) {
      throw new Error(`配置文件 YAML 解析失败 (${foundPath}): ${error.message}`);
    }

    if (error instanceof Error) {
      throw new Error(`加载配置失败 (${foundPath}): ${error.message}`);
    }

    throw new Error(`加载配置失败 (${foundPath}): 未知错误`);
  }
}
