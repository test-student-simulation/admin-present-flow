import { DurableObject } from "cloudflare:workers";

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

			const stub = ctx.exports.WebSocketRoom.getByName("main");
			return stub.fetch(request);
		}

		return new Response(`Hello ${env.WORLD}!`);
	},
} satisfies ExportedHandler<Env>;

export class WebSocketRoom extends DurableObject {
	async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
		for (const socket of this.ctx.getWebSockets()) {
			socket.send(message);
		}
	}
	async fetch(request: Request): Promise<Response> {
		const pair = new WebSocketPair();
		const [client, server] = Object.values(pair);

		this.ctx.acceptWebSocket(server);

		return new Response(null, {
			status: 101,
			webSocket: client,
		});
	}
}
