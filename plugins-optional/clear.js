const store = require('../lib/lightweight_store');

/**
 * Resolve own PN JID. Baileys 7 sock.user.id can be a LID ("123:63@lid"),
 * NOT a phone JID — deriving self as user.id.split(':')[0] +
 * '@s.whatsapp.net' yields a nonexistent number. Prefer a PN-shaped
 * creds.me.id / user.id, else map LID -> PN via lidMapping; unresolved
 * returns undefined so the participant field is omitted (safe fallback).
 */
async function resolveSelfPnJid(sock) {
    const bare = (j) => (j ? String(j).split(':')[0].split('@')[0] : null);
    const domain = (j) => (j && String(j).includes('@') ? String(j).split('@')[1] : null);
    let lid = null;
    for (const c of [sock?.authState?.creds?.me?.id, sock?.user?.id, sock?.authState?.creds?.me?.lid, sock?.user?.lid]) {
        if (!c) continue;
        if (domain(c) === 's.whatsapp.net') return bare(c) + '@s.whatsapp.net';
        if (domain(c) === 'lid' && !lid) lid = bare(c) + '@lid';
    }
    if (lid && typeof sock?.signalRepository?.lidMapping?.getPNForLID === 'function') {
        try {
            const mapped = await sock.signalRepository.lidMapping.getPNForLID(lid);
            if (mapped && /^\d+$/.test(bare(mapped) || '')) return bare(mapped) + '@s.whatsapp.net';
        } catch (_) {}
    }
    return undefined;
}

module.exports = {
    command: 'clear',
    aliases: ['clearchat', 'clr', 'clean'],
    category: 'owner',
    description: 'Clear all messages in current chat or group (keeps chat thread, wipes message history)',
    usage: '.clear',
    ownerOnly: true,

    async handler(sock, message, args, context = {}) {
        const chatId = context.chatId || message.key.remoteJid;
        const channelInfo = context.channelInfo || {};
        const isGroup = chatId.endsWith('@g.us');
        const targetName = isGroup ? 'Group' : 'Chat';

        try {
            const statusMsg = await sock.sendMessage(chatId, {
                text: `🧹 *Clearing whole ${targetName}...*`,
                ...channelInfo
            }, { quoted: message });

            // 1. Fetch real messages from store
            let chatMessages = [];
            if (store && typeof store.loadMessages === 'function') {
                chatMessages = await store.loadMessages(chatId, 100);
            } else if (store && store.messages && store.messages[chatId]) {
                chatMessages = Array.isArray(store.messages[chatId]) 
                    ? store.messages[chatId] 
                    : Object.values(store.messages[chatId]);
            }

            // 2. Prepare valid lastMessages list for Baileys clearChatAction
            let lastMessages = [];
            const selfPnJid = isGroup ? await resolveSelfPnJid(sock) : undefined;
            if (chatMessages && chatMessages.length > 0) {
                lastMessages = chatMessages.map(m => {
                    const id = m.key?.id || m.id;
                    const fromMe = Boolean(m.key?.fromMe ?? m.fromMe);
                    const timestamp = Number(m.messageTimestamp || m.timestamp) || Math.floor(Date.now() / 1000);
                    const participant = (isGroup && !fromMe)
                        ? (m.key?.participant || m.participant || selfPnJid)
                        : undefined;

                    return {
                        key: {
                            id,
                            remoteJid: chatId,
                            fromMe,
                            ...(participant ? { participant } : {})
                        },
                        messageTimestamp: timestamp
                    };
                }).filter(m => m.key.id);
            }

            // Always ensure at least the current command message is present
            if (lastMessages.length === 0 && message?.key?.id) {
                const isFromMe = Boolean(message.key.fromMe);
                const participant = (isGroup && !isFromMe)
                    ? (message.key.participant || selfPnJid)
                    : undefined;

                lastMessages.push({
                    key: {
                        id: message.key.id,
                        remoteJid: chatId,
                        fromMe: isFromMe,
                        ...(participant ? { participant } : {})
                    },
                    messageTimestamp: Number(message.messageTimestamp) || Math.floor(Date.now() / 1000)
                });
            }

            // 3. Perform official WhatsApp Web app-state clearChat mutation
            if (lastMessages.length > 0) {
                await sock.chatModify({
                    clear: true,
                    lastMessages: lastMessages
                }, chatId).catch(err => {
                    console.warn(`[CLEAR] chatModify clear error for ${chatId}:`, err.message);
                });
            }

            // 4. Wipe local message database / store cache
            if (store && typeof store.deleteChat === 'function') {
                await store.deleteChat(chatId).catch(() => {});
            }

            // 5. Delete confirmation status bubble after 2 seconds
            if (statusMsg && statusMsg.key) {
                setTimeout(async () => {
                    await sock.sendMessage(chatId, { delete: statusMsg.key }).catch(() => {});
                }, 2000);
            }

        } catch (error) {
            console.error('Error in clear command:', error);
            await sock.sendMessage(chatId, {
                text: "❌ *Failed to clear chat:* " + error.message,
                ...channelInfo
            }, { quoted: message });
        }
    }
};
