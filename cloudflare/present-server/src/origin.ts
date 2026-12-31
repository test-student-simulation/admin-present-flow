/** `cf dev` で動かすときの ALLOWED_ORIGIN の値 */
export const LOCAL_DEVELOPMENT = "local-development";

const NEXT_DEV_PORT = 3000;

/**
 * 本番の Worker に、手元の Next.js（`npm run dev`）からもつなげるようにする。
 * 本番の画面だけに限るときは false にしてデプロイする。
 */
const ALLOW_LOCAL_NEXT = true;

/** localhost と、スマホから見るときの LAN 内のIPアドレス。インターネット上のサイトは含まない。 */
const LOCAL_NEXT =
	/^http:\/\/(?:localhost|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}):3000$/;

/**
 * WebSocket 接続を許可するページかどうか。
 *
 * `cf dev` では、Worker と同じパソコンの Next.js だけを許可する。
 */
export function isAllowedOrigin(
	origin: string | null,
	workerUrl: URL,
	allowedOrigin: string,
): boolean {
	if (origin === null) {
		return false;
	}
	if (allowedOrigin === LOCAL_DEVELOPMENT) {
		return origin === `http://${workerUrl.hostname}:${NEXT_DEV_PORT}`;
	}
	return origin === allowedOrigin || (ALLOW_LOCAL_NEXT && LOCAL_NEXT.test(origin));
}
