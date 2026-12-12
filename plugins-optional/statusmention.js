'use strict';
/**
 * statusmention — status-mention moderation for groups.
 * Ported from PGWIZ-MD (main through PR #22) as a self-contained plugin:
 * status-mention detection + JID masking are inlined (no customBaileys dep).
 *
 * When someone mentions the group in their status, WhatsApp delivers a
 * groupStatusMentionMessage notice into the group. Per-group action:
 *   off | notify (default) | warn | kick
 * warn: warn each time, kick after warnLimit warnings. Admins exempt.
 * Settings + warn counts persisted via lightweight_store when the host
 * provides it, else ../data/statusMention.json.
 *
 * Host wiring: call `handleStatusMention(sock, chatId, message, senderId)`
 * for incoming group messages.
 */
const fs = require('fs');
const path = require('path');

let store = null;
try { store = require('../lib/lightweight_store'); } catch (_) { store = null; }

const filePath = path.join(__dirname, '..', 'data', 'statusMention.json');
const ACTIONS = ['off', 'notify', 'warn', 'kick'];
const DEFAULTS = { action: 'notify', warnLimit: 3 };
const warnCounts = new Map(); // `${chatId}:${sender}` -> count (also persisted)

function maskJid(jid) {
    const [user, server] = String(jid || '').split('@');
    const bare = (user || '').split(':')[0];
    return `${bare.slice(0, 3)}***${bare.slice(-2)}@${server || ''}`;
}

/** Detect a status-mention notice (group or user) in a raw WA message. */
function getStatusMentionInfo(message) {
    const inner = message?.message || message;
    const group = inner?.groupStatusMentionMessage?.message?.protocolMessage;
    const user = inner?.statusMentionMessage?.message?.protocolMessage;
    const protocol = group || user;
    if (!protocol) return null;
    // STATUS_MENTION_MESSAGE = 25 in proto; accept numeric or string form
    if (!(protocol.type === 25 || protocol.type === 'STATUS_MENTION_MESSAGE')) return null;
    return { statusId: protocol.key?.id, statusKey: protocol.key, isGroupMention: !!group };
}

function readFileState() {
    try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (_) { return {}; }
}
function writeFileState(state) {
    try {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, JSON.stringify(state, null, 2));
    } catch (e) { console.error('[STATUS-MENTION] persist failed:', e.message); }
}

async function getPersisted(chatId, key) {
    if (store && typeof store.getSetting === 'function') {
        return store.getSetting(chatId, key).catch(() => null);
    }
    const state = readFileState();
    return state[`${chatId}:${key}`] ?? null;
}
async function setPersisted(chatId, key, value) {
    if (store && typeof store.saveSetting === 'function') {
        await store.saveSetting(chatId, key, value);
        return;
    }
    const state = readFileState();
    state[`${chatId}:${key}`] = value;
    writeFileState(state);
}

async function readSetting(chatId) {
    try {
        const per = await getPersisted(chatId, 'statusMention');
        if (per && ACTIONS.includes(per.action)) return { ...DEFAULTS, ...per };
        const global = await getPersisted('global', 'statusMention');
        if (global && ACTIONS.includes(global.action)) return { ...DEFAULTS, ...global };
    } catch (_) {}
    return { ...DEFAULTS };
}

async function writeSetting(chatId, cfg) {
    await setPersisted(chatId, 'statusMention', cfg);
}

function isAdmin(participants, jid) {
    const norm = (j) => String(j || '').replace(/:\d+@/, '@');
    const p = (participants || []).find(x => norm(x.id) === norm(jid) || norm(x.lid) === norm(jid) || norm(x.phoneNumber) === norm(jid));
    return !!(p && (p.admin === 'admin' || p.admin === 'superadmin'));
}

async function handleStatusMention(sock, chatId, message, senderId) {
    try {
        if (!chatId?.endsWith('@g.us') || message?.key?.fromMe) return false;
        const info = getStatusMentionInfo(message);
        if (!info) return false;
        const cfg = await readSetting(chatId);
        if (cfg.action === 'off') return true;
        const meta = await sock.groupMetadata(chatId).catch(() => null);
        const participants = meta?.participants || [];
        if (isAdmin(participants, senderId)) return true;
        console.log(`[STATUS-MENTION] group=${maskJid(chatId)} sender=${maskJid(senderId)} action=${cfg.action}`);
        const tag = `@${String(senderId).split('@')[0].split(':')[0]}`;
        const admins = participants.filter(p => p.admin).map(p => p.id).filter(Boolean);
        if (cfg.action === 'notify') {
            await sock.sendMessage(chatId, {
                text: `📢 ${tag} mentioned this group in their status.`,
                mentions: [senderId, ...admins]
            }).catch(() => {});
        } else if (cfg.action === 'warn') {
            const k = `${chatId}:${senderId}`;
            let count = (warnCounts.get(k) || 0) + 1;
            try {
                const saved = await getPersisted(chatId, `statusMentionWarns:${senderId}`);
                if (typeof saved === 'number') count = saved + 1;
                await setPersisted(chatId, `statusMentionWarns:${senderId}`, count);
            } catch (_) {}
            warnCounts.set(k, count);
            if (count >= (cfg.warnLimit || 3)) {
                await sock.sendMessage(chatId, { text: `🚫 ${tag} removed: status-mention limit (${count}/${cfg.warnLimit}) reached.`, mentions: [senderId] }).catch(() => {});
                await sock.groupParticipantsUpdate(chatId, [senderId], 'remove').catch(e => console.error('[STATUS-MENTION] kick failed:', e.message));
                warnCounts.delete(k);
                try { await setPersisted(chatId, `statusMentionWarns:${senderId}`, 0); } catch (_) {}
            } else {
                await sock.sendMessage(chatId, { text: `⚠️ ${tag}, mentioning this group in your status is not allowed. Warning ${count}/${cfg.warnLimit}.`, mentions: [senderId] }).catch(() => {});
            }
        } else if (cfg.action === 'kick') {
            await sock.sendMessage(chatId, { text: `🚫 ${tag} removed for mentioning this group in their status.`, mentions: [senderId] }).catch(() => {});
            await sock.groupParticipantsUpdate(chatId, [senderId], 'remove').catch(e => console.error('[STATUS-MENTION] kick failed:', e.message));
        }
        return true;
    } catch (e) {
        console.error('[STATUS-MENTION] error:', e.message);
        return false;
    }
}

module.exports = {
    command: 'statusmention',
    aliases: ['antistatusmention', 'statusmentionguard'],
    category: 'group',
    description: 'Status-mention moderation in groups: off|notify|warn|kick',
    usage: '.statusmention [off|notify|warn|kick] [warnlimit <n>]',
    groupOnly: true,
    adminOnly: true,
    handleStatusMention,
    getStatusMentionInfo,
    readSetting,
    async handler(sock, message, args, context = {}) {
        const chatId = context.chatId || message.key.remoteJid;
        if (!chatId.endsWith('@g.us')) return sock.sendMessage(chatId, { text: 'Group only.' }, { quoted: message });
        const cfg = await readSetting(chatId);
        const sub = (args[0] || '').toLowerCase();
        if (!sub) {
            return sock.sendMessage(chatId, { text: `📢 *Status Mention Guard*\nAction: *${cfg.action}*\nWarn limit: *${cfg.warnLimit}*\n\nUsage: .statusmention off|notify|warn|kick\n.statusmention warnlimit <n>` }, { quoted: message });
        }
        if (sub === 'warnlimit') {
            const n = parseInt(args[1], 10);
            if (!n || n < 1 || n > 10) return sock.sendMessage(chatId, { text: 'Warn limit must be 1-10.' }, { quoted: message });
            cfg.warnLimit = n;
            await writeSetting(chatId, cfg);
            return sock.sendMessage(chatId, { text: `✅ Warn limit set to ${n}.` }, { quoted: message });
        }
        if (!ACTIONS.includes(sub)) return sock.sendMessage(chatId, { text: 'Use: off | notify | warn | kick' }, { quoted: message });
        cfg.action = sub;
        await writeSetting(chatId, cfg);
        return sock.sendMessage(chatId, { text: `✅ Status-mention action set to *${sub}* for this group.` }, { quoted: message });
    }
};
