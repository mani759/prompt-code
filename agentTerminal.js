// const vscode = require("vscode");

// class AgentTerminal {
//   show() {
//     this.ensure();
//     this.terminal.show(true); // true = don't steal focus from the chat box
//   }

//   write(text) {
//     this.ensure();
//     const t = text.replace(/\r?\n/g, "\r\n"); // terminals need \r\n
//     if (this.ready) this.emitter.fire(t);
//     else this.queue.push(t); // terminal not open yet, so hold the text
//   }

//   ensure() {
//     if (this.terminal && this.terminal.exitStatus === undefined) return;
//     this.ready = false;
//     this.queue = [];
//     this.emitter = new vscode.EventEmitter();
//     this.terminal = vscode.window.createTerminal({
//       name: "CodeAgent",
//       pty: {
//         onDidWrite: this.emitter.event,
//         open: () => {
//           this.ready = true;
//           this.queue.forEach((t) => this.emitter.fire(t));
//           this.queue = [];
//         },
//         close: () => {
//           this.terminal = undefined;
//         },
//       },
//     });
//   }

//   dispose() {
//     this.terminal?.dispose();
//   }
// }

// module.exports = { AgentTerminal };

const vscode = require("vscode");

class AgentTerminal {
  constructor(name = "CodeAgent", { onClose, onInterrupt } = {}) {
    this.name = name;
    this.onClose = onClose;
    this.onInterrupt = onInterrupt;
  }

  show() {
    this.ensure();
    this.terminal.show(true); // true = don't steal focus from the chat box
  }

  write(text) {
    this.ensure();
    const t = text.replace(/\r?\n/g, "\r\n"); // terminals need \r\n
    if (this.ready) this.emitter.fire(t);
    else this.queue.push(t); // terminal not open yet, so hold the text
  }

  ensure() {
    if (this.terminal && this.terminal.exitStatus === undefined) return;
    this.ready = false;
    this.queue = [];
    this.emitter = new vscode.EventEmitter();
    this.terminal = vscode.window.createTerminal({
      name: this.name,
      pty: {
        onDidWrite: this.emitter.event,
        open: () => {
          this.ready = true;
          this.queue.forEach((t) => this.emitter.fire(t));
          this.queue = [];
        },
        close: () => {
          this.terminal = undefined;
          this.onClose?.();
        },
        handleInput: (data) => {
          if (data === "\x03") this.onInterrupt?.(); // Ctrl+C
        },
      },
    });
  }

  dispose() {
    this.terminal?.dispose();
  }
}

module.exports = { AgentTerminal };
