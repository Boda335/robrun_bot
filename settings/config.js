require('dotenv').config({ quiet: true });
const bot = {
  TOKEN: process.env.TOKEN || 'BOT_TOKEN',
  PREFIX: process.env.PREFIX || 'BOT_PREFIX',
  ID: process.env.ID || 'CLIENT_ID',
  REMEMBER_ENCRYPTION_KEY: process.env.REMEMBER_ENCRYPTION_KEY || '',
  NODE_ENV: process.env.NODE_ENV || 'development',
  LOGTAIL_ENABLE: process.env.LOGTAIL_ENABLE === 'true',
  LOGTAIL_SOURCE_TOKEN: process.env.LOGTAIL_SOURCE_TOKEN || '',
  LOGTAIL_INGESTION_HOST: process.env.LOGTAIL_INGESTION_HOST || '',
  DASHBOARD_ENABLED: process.env.DASHBOARD_ENABLED === 'true',
  DASHBOARD_PORT: Number(process.env.DASHBOARD_PORT || 3000),
  DASHBOARD_HOST: process.env.DASHBOARD_HOST || '127.0.0.1',
  TEAM_ADMIN_ROLE_ID: process.env.TEAM_ADMIN_ROLE_ID || '',
  TEAM_INFO_CHANNEL_ID: process.env.TEAM_INFO_CHANNEL_ID || '',
  HOUSE_INFO_CHANNEL_ID: process.env.HOUSE_INFO_CHANNEL_ID || '',
  PENALTY_NOTIFICATION_CHANNEL_ID: process.env.PENALTY_NOTIFICATION_CHANNEL_ID || '',
  HOUSE_NOTIFICATION_CHANNEL_ID: process.env.HOUSE_NOTIFICATION_CHANNEL_ID || '',
  MEMBER_SERVICES_GUILD_ID: process.env.MEMBER_SERVICES_GUILD_ID || '',
  MEMBER_SERVICES_CHANNEL_ID: process.env.MEMBER_SERVICES_CHANNEL_ID || '',
  RAID_ANNOUNCEMENTS_CHANNEL_ID: process.env.RAID_ANNOUNCEMENTS_CHANNEL_ID || '',
  RAID_NOTIFICATION_ROLE_ID: process.env.RAID_NOTIFICATION_ROLE_ID || '',
  RAID_COOLDOWN_MS: Number(process.env.RAID_COOLDOWN_MS || 3600000),
  MEMBER_DM_DELAY_MS: Number(process.env.MEMBER_DM_DELAY_MS || 1000),
  SELL_REQUESTS_CHANNEL_ID: process.env.SELL_REQUESTS_CHANNEL_ID || '',
  SELL_ANNOUNCEMENTS_CHANNEL_ID: process.env.SELL_ANNOUNCEMENTS_CHANNEL_ID || '',
  SELL_PANEL_SESSION_TTL_MS: Number(process.env.SELL_PANEL_SESSION_TTL_MS || 840000),
  SERVER_TIMEZONE: process.env.SERVER_TIMEZONE || 'Africa/Cairo',
  Owners: (process.env.OWNER_IDS || '').split(',').map(id => id.trim()).filter(id => /^\d{17,20}$/.test(id)),
  Dev: process.env.DEVELOPER_LABEL || 'Bot Developer',
  DevTeam: process.env.DEVELOPER_TEAM_LABEL || 'Development Team',
};

const embedSettings = {
  color: '#9f4015',
  color_hex: 0x9f4015,

  successcolor: '#28a745',
  successcolor_hex: 0x28a745,

  warningcolor: '#ffcc00',
  warningcolor_hex: 0xffcc00,

  errorcolor: '#b50b0b',
  errorcolor_hex: 0xb50b0b,
};
const options = {
  embedFooter: true,
  debugMode: process.env.NODE_ENV !== 'production',
  dashboardProduction: true,
};
const emojiSettings = {
  ERROR: '❌',
  SUCCESS: '✅',
  disabled: '🔴',
  enabled: '🟢',
  cleared: '🧹',
  time: '⏲️',
  ping: '🏓',
  bot: '🤖',
};

const links = {
  store: process.env.STORE_URL || '',
  inviteURL: `https://discord.com/api/oauth2/authorize?client_id=BOTID&permissions=6508997968&scope=bot%20applications.commands`,
  DiscordServer: process.env.SUPPORT_SERVER_URL || '',
  Devloper: process.env.DEVELOPER_URL || '',
};

const slashSettings = {
  global: true,
  guildIDS: (process.env.SLASH_GUILD_IDS || '').split(',').map(id => id.trim()).filter(id => /^\d{17,20}$/.test(id)),
};

module.exports = {
  ...bot,
  embed: embedSettings,
  emoji: emojiSettings,
  links,
  options,
  slash: slashSettings,
};
