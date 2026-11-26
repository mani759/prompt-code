const openai = require("./openai-compat");

function streamChat(opts) {
  switch (opts.provider.type) {
    case "openai":
    default:
      return openai.streamChat(opts);
  }
}

module.exports = { streamChat };
