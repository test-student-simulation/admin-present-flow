/** `cf dev` で動かすときの ALLOWED_ORIGIN の値 */
export const LOCAL_DEVELOPMENT = "local-development";

const NEXT_DEV_PORT = 3000;

/**
 * WebSocket 接続を許可するページかどうか。
 *
 * 手元で動かすときは、Worker と同じパソコンの Next.js（ポート3000）だけを許可する。
 * localhost でも、スマホから見るときの 192.168.x.x でも、そのまま使える。
 */
export function isAllowedOrigin(
	origin: string | null,
	workerUrl: URL,
	allowedOrigin: string,
): boolean {
	return allowedOrigin === LOCAL_DEVELOPMENT
		? origin === `http://${workerUrl.hostname}:${NEXT_DEV_PORT}`
		: origin === allowedOrigin;
}
