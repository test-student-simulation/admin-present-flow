"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { RoomClient } from "./room-client";

export function useRoom(role: "student" | "admin") {
  const [client] = useState(() => new RoomClient(role));
  const state = useSyncExternalStore(
    client.subscribe,
    client.getState,
    client.getServerState,
  );

  useEffect(() => client.start(), [client]);

  return { state, send: client.send, clearError: client.clearError };
}
