/* global acquireVsCodeApi */
const vscode = acquireVsCodeApi();
const handlers = {};
let anyHandlers = [];

window.addEventListener("message", (e) => {
  const { event, payload } = e.data;
  if (event === "connect") socket.connected = true;
  (handlers[event] || []).forEach((fn) => fn(payload));
  anyHandlers.forEach((fn) => fn(event, payload));
});

export const socket = {
  connected: false,
  on(event, fn) {
    (handlers[event] ||= []).push(fn);
  },
  off(event, fn) {
    handlers[event] = (handlers[event] || []).filter((f) => f !== fn);
  },
  onAny(fn) {
    anyHandlers.push(fn);
  },
  offAny() {
    anyHandlers = [];
  },
  emit(event, payload) {
    vscode.postMessage({ event, payload });
  },
};
