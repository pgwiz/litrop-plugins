// Mirrors PGWIZ-MD gitclone.js, keeping the gitclone2 command name.
// Owner/repo are charset-validated before they reach the GitHub API URL.
module.exports = {
  command: 'gitclone2',
  aliases: ['githubdl2', 'clone2'],
  category: 'download',
  description: 'Download a GitHub repository as a ZIP file',
  usage: '.gitclone2 <github-link>',

  async handler(sock, message, args, context = {}) {
    const chatId = context.chatId || message.key.remoteJid;
    const channelInfo = context.channelInfo || {};
    const input = (args || []).join(' ').trim();

    if (!input) {
      return await sock.sendMessage(chatId, {
        text: '❌ *Missing Link!*\n\nExample: .gitclone2 https://github.com/pgwiz/PGWIZ-MD',
        ...channelInfo
      }, { quoted: message });
    }

    let user = '';
    let repo = '';
    const match = input.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+)/i);
    if (match) {
      user = match[1];
      repo = match[2].replace(/\.git$/i, '');
    } else if ((args || []).length >= 2) {
      user = args[0].trim();
      repo = args[1].trim().replace(/\.git$/i, '');
    }
    if (!/^[A-Za-z0-9_.-]+$/.test(user) || !/^[A-Za-z0-9_.-]+$/.test(repo) || user.includes('..') || repo.includes('..')) {
      return await sock.sendMessage(chatId, { text: '⚠️ *Invalid GitHub link!*', ...channelInfo }, { quoted: message });
    }

    try {
      await sock.sendMessage(chatId, { text: '✳️ *Wait, sending repository...*', ...channelInfo }, { quoted: message });
      await sock.sendMessage(chatId, {
        document: { url: `https://api.github.com/repos/${user}/${repo}/zipball` },
        fileName: `${repo}.zip`,
        mimetype: 'application/zip',
        caption: `📦 *Repository:* ${user}/${repo}`,
        ...channelInfo
      }, { quoted: message });
    } catch (err) {
      console.error('Gitclone2 Error:', err.message);
      await sock.sendMessage(chatId, { text: '❌ *Failed to download the repository.* Make sure it is public.', ...channelInfo }, { quoted: message });
    }
  }
};
