import { EventEmitter } from "node:events";

export class VeloraEventBus<TEvents extends Record<string, unknown>> {
  private readonly emitter = new EventEmitter();

  emit<K extends keyof TEvents>(event: K, payload: TEvents[K]): void {
    this.emitter.emit(String(event), payload);
  }

  on<K extends keyof TEvents>(event: K, listener: (payload: TEvents[K]) => void): void {
    this.emitter.on(String(event), listener);
  }
}
