import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";

/**
 * localStorage に保存する文字列の形式。
 * 業務データは JSON で数 MB になり、ブラウザの保存上限（5MB 前後、Safari ではさらに小さいことがある）に
 * 近づくため、JSON を deflate で圧縮して base64 にしてから保存する。
 *
 * 形式：  "z1:" + base64(deflate(JSON))
 * 以前の形式（JSON をそのまま保存したもの）も読み込める。
 */
const COMPRESSED_PREFIX = "z1:";
const CHUNK = 0x8000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** 値を保存用の文字列にする */
export function encodeStored(value: unknown): string {
  const json = JSON.stringify(value);
  return COMPRESSED_PREFIX + bytesToBase64(deflateSync(strToU8(json), { level: 6 }));
}

/** 保存用の文字列を値に戻す。読めないときは例外を投げる */
export function decodeStored(text: string): unknown {
  if (text.startsWith(COMPRESSED_PREFIX)) {
    const json = strFromU8(inflateSync(base64ToBytes(text.slice(COMPRESSED_PREFIX.length))));
    return JSON.parse(json);
  }
  return JSON.parse(text);
}
