module.exports = {
  command: 'tagall',
  aliases: ['everyone', 'all'],
  category: 'admin',
  description: 'Tag all group members with their usernames',
  usage: '.tagall',
  groupOnly: true,
  adminOnly: true,

  async handler(sock, message, args, context = {}) {
    const chatId = context.chatId || message.key.remoteJid;
    const channelInfo = context.channelInfo || {};

    // adminOnly is enforced by the message handler; this in-handler check
    // is defence in depth for loaders that do not enforce the flag.
    const allowed = context.isSenderAdmin || context.senderIsOwnerOrSudo || message.key.fromMe;
    if (context.isSenderAdmin !== undefined && !allowed) {
      return await sock.sendMessage(chatId, {
        text: '❌ Only group admins can tag everyone.',
        ...channelInfo
      }, { quoted: message });
    }

    try {
      const groupMetadata = await sock.groupMetadata(chatId);
      const participants = groupMetadata.participants || [];

      if (participants.length === 0) {
        await sock.sendMessage(chatId, {
          text: 'No participants found in the group.',
          ...channelInfo
        }, { quoted: message });
        return;
      }

      let messageText = '🔊 *Hello Everyone:*\n\n';
      participants.forEach(participant => {
        // Prefer the phone-number JID for display when the participant
        // id is a LID; mentions still use the participant id.
        const display = participant.phoneNumber || participant.id;
        messageText += `@${String(display).split('@')[0]}\n`;
      });

      await sock.sendMessage(chatId, {
        text: messageText.trim(),
        mentions: participants.map(p => p.id),
        ...channelInfo
      });
    } catch (error) {
      console.error('Error in tagall command:', error.message);
      await sock.sendMessage(chatId, {
        text: 'Failed to tag all members.',
        ...channelInfo
      }, { quoted: message });
    }
  }
};
