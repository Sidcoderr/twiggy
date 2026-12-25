// In-process pub/sub for live UI updates (cart panel, order tracking). One process = one bus;
// with several instances you would swap this for Postgres LISTEN/NOTIFY or Redis.
import { EventEmitter } from "node:events";

export const bus = new EventEmitter();
bus.setMaxListeners(1000);

export const emitCart = (userId: string) => bus.emit("cart", { userId });
export const emitOrder = (userId: string, order: unknown) => bus.emit("order", { userId, order });
