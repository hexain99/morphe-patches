// A plugin's own file format, for data that only the plugin reads back: a line naming the format,
// then the data's JSON gzipped as base64, since the device saves and opens files as text. With a
// password the gzipped JSON is an armored age file instead (age.ts), which `age -d` also opens.
import { decrypt, encrypt, isAgeArmor } from './age.ts';
import type { AgeBinary } from './age.ts';
import { fromBytes, toBytes } from './binary.ts';
import type { Binary } from './binary.ts';

/** What packing a file takes of the device's binary methods. */
export type FileBinary = Pick<Binary, 'utf8Encode' | 'utf8Decode' | 'gzip' | 'gunzip'> & AgeBinary;

const passwordBytes = async (binary: FileBinary, password: string) =>
  toBytes(await binary.utf8Encode(password));

/** The file's text, encrypted to the password unless it is ''. */
export async function packFile(
  binary: FileBinary,
  format: string,
  data: unknown,
  password: string,
): Promise<string> {
  const packed = await binary.gzip(await binary.utf8Encode(JSON.stringify(data)));
  return password
    ? encrypt(binary, await passwordBytes(binary, password), toBytes(packed))
    : `${format}\n${packed}`;
}

/**
 * The parsed JSON in a file's text, with the password it was encrypted to. Nothing says that an
 * encrypted file is of the format, so check what it holds. Throws, with why for the player:
 * `words.foreign` for a file of another format and `words.damaged` for one that cannot be unpacked.
 */
export async function unpackFile(
  binary: FileBinary,
  format: string,
  text: string,
  password: string,
  words: { foreign: string; damaged: string },
): Promise<unknown> {
  let packed: string;
  if (isAgeArmor(text)) {
    if (!password) {
      throw new Error('암호화된 파일임. 비밀번호를 입력하고 다시 가져와 주세요');
    }
    packed = fromBytes(await decrypt(binary, await passwordBytes(binary, password), text));
  } else {
    const [first, rest] = text.trim().split(/\r?\n/);
    if (first !== format || !rest) {
      throw new Error(words.foreign);
    }
    packed = rest.trim();
  }
  try {
    return JSON.parse(await binary.utf8Decode(await binary.gunzip(packed))) as unknown;
  } catch {
    throw new Error(words.damaged);
  }
}
