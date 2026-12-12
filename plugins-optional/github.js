const fs = require('fs');
const path = require('path');
const settings = require('../settings');
const { HTTP_TIMEOUT } = require('../lib/apiUtils');

module.exports = {
  command: 'script',
  aliases: ['repo', 'sc'],
  category: 'info',
  description: 'Get information about the PGWIZ-MD GitHub repository',
  usage: '.script',
  async handler(sock, message, args, context = {}) {
    const axios = require('axios');
    const chatId = context.chatId || message.key.remoteJid;
    const channelInfo = context.channelInfo || {};
    const botName = settings.botName || 'PGWIZ-MD';

    try {
      const res = await axios.get('https://api.github.com/repos/pgwiz/PGWIZ-MD', {
        timeout: HTTP_TIMEOUT,
        headers: { 'User-Agent': 'PGWIZ-MD', Accept: 'application/vnd.github+json' }
      });
      const json = res.data;

      let txt = `*乂  ${botName}  乂*\n\n`;
      txt += `✩  *Name* : ${json.name}\n`;
      txt += `✩  *Watchers* : ${json.watchers_count}\n`;
      txt += `✩  *Size* : ${(json.size / 1024).toFixed(2)} MB\n`;
      txt += `✩  *Last Updated* : ${new Date(json.updated_at).toLocaleString('en-GB')}\n`;
      txt += `✩  *URL* : ${json.html_url}\n`;
      txt += `✩  *Forks* : ${json.forks_count}\n`;
      txt += `✩  *Stars* : ${json.stargazers_count}\n\n`;
      txt += `💥 *${botName}*`;

      // The banner image is optional in the light build; never crash on it.
      const imgPath = path.join(__dirname, '../assets/bot_image.jpg');
      if (fs.existsSync(imgPath)) {
        await sock.sendMessage(chatId, { image: fs.readFileSync(imgPath), caption: txt, ...channelInfo }, { quoted: message });
      } else {
        await sock.sendMessage(chatId, { text: txt, ...channelInfo }, { quoted: message });
      }
    } catch (error) {
      console.error('Error in github command:', error.message);
      await sock.sendMessage(chatId, { text: '❌ Error fetching repository information.', ...channelInfo }, { quoted: message });
    }
  }
};
