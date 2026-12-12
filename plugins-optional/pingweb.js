const axios = require('axios');
const { assertPublicUrl } = require('../lib/freeProviders');

module.exports = {
  command: 'pingweb',
  aliases: ['pweb'],
  category: 'general',
  description: 'Check bot response time and ping a website',
  usage: '.pingweb [website URL]',

  async handler(sock, message, args, context = {}) {
    const chatId = context.chatId || message.key.remoteJid;
    const channelInfo = context.channelInfo || {};
    const url = (args || []).join(' ').trim();

    const startBot = Date.now();
    const sent = await sock.sendMessage(chatId, {
      text: '🏓 Pinging...',
      ...channelInfo
    }, { quoted: message });
    const botLatency = Date.now() - startBot;

    let responseText = `🏓 *Pong!*\n\n📶 *Bot Latency:* ${botLatency}ms`;

    if (url) {
      let testUrl = url;
      if (!/^https?:\/\//i.test(testUrl)) testUrl = 'https://' + testUrl;
      let urlObj;
      try {
        // SSRF guard: never fetch private/loopback targets from chat input.
        urlObj = assertPublicUrl(testUrl);
      } catch {
        responseText += `\n\n❌ *Invalid or private URL*\n💡 Example: .pingweb google.com`;
        return await sock.sendMessage(chatId, { text: responseText, edit: sent.key, ...channelInfo });
      }
      try {
        const startWeb = Date.now();
        const response = await axios.get(urlObj.toString(), {
          timeout: 10000,
          // Do not follow redirects: a public URL could bounce to a
          // private one. A 3xx still proves the site is reachable.
          maxRedirects: 0,
          maxContentLength: 64 * 1024,
          validateStatus: () => true,
          headers: { 'User-Agent': 'Mozilla/5.0' }
        });
        const webLatency = Date.now() - startWeb;
        responseText += `\n\n🌐 *Website:* ${urlObj.hostname}`;
        responseText += `\n⚡ *Response Time:* ${webLatency}ms`;
        responseText += `\n📡 *Status:* ${response.status} ${response.statusText || ''}`;
        responseText += `\n✅ *Reachable:* Yes`;
      } catch (error) {
        // axios throws on redirect when maxRedirects is 0 in some versions;
        // a response object still means reachable.
        if (error.response) {
          responseText += `\n\n🌐 *Website:* ${urlObj.hostname}`;
          responseText += `\n📡 *Status:* ${error.response.status} ${error.response.statusText || ''}`;
          responseText += `\n✅ *Reachable:* Yes`;
        } else if (error.code === 'ENOTFOUND') {
          responseText += `\n\n🌐 *Website:* ${urlObj.hostname}\n❌ *Error:* Domain not found`;
        } else if (error.code === 'ETIMEDOUT' || error.code === 'ECONNABORTED') {
          responseText += `\n\n🌐 *Website:* ${urlObj.hostname}\n❌ *Error:* Connection timeout`;
        } else {
          responseText += `\n\n🌐 *Website:* ${urlObj.hostname}\n❌ *Error:* ${error.message}`;
        }
      }
    } else {
      responseText += `\n\n💡 *Tip:* Use \`.pingweb <url>\` to test website response time`;
      responseText += `\n📝 *Example:* .pingweb google.com`;
    }

    await sock.sendMessage(chatId, {
      text: responseText,
      edit: sent.key,
      ...channelInfo
    });
  }
};
