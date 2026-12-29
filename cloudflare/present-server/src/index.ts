import { isAllowedOrigin } from "./origin.ts";

export { WebSocketRoom } from "./room.ts";

export default {
	async fetch(request, env, ctx): Promise<Response> {
		const url = new URL(request.url);

		if (url.pathname === "/websocket") {
			if (request.method !== "GET") {
				return new Response("Method Not Allowed", { status: 405 });
			}

			if (request.headers.get("Upgrade") !== "websocket") {
				return new Response("Expected Upgrade: websocket", {
					status: 426,
				});
			}

			// 許可したサイトのページからの接続だけを受け付ける。
			if (!isAllowedOrigin(request.headers.get("Origin"), url, env.ALLOWED_ORIGIN)) {
				return new Response("Forbidden", { status: 403 });
			}

			const stub = ctx.exports.WebSocketRoom.getByName("main");
			return stub.fetch(request);
		}

		return new Response(`Hello ${env.WORLD}!`);
	},
} satisfies ExportedHandler<Env>;
