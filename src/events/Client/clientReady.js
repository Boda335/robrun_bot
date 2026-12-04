const { ActivityType } = require('discord.js');
const registerSlashCommands = require('../../functions/registerSlashCommands');
const framework = require('../../../settings/framework.js');
const BEV = require('@base/baseEvents');
const { syncAllTeamMessages } = require('../../core/teamMessages');
const { syncAllHouseMessages } = require('../../core/houseRegistration');

/** @type {BEV.BaseEvent<"clientReady">} */
module.exports = {
  name: 'clientReady',
  target: 'client',
  once: true,
  async execute(client) {
    const presenceConfig = framework.presence || {};
    if (presenceConfig.enabled) {
      const names = Array.isArray(presenceConfig.names) ? presenceConfig.names : [presenceConfig.names];

      let index = 0;
      setInterval(() => {
        client.user.setActivity({ name: names[index], type: ActivityType[presenceConfig.type] || ActivityType.Playing, url: presenceConfig.type.toUpperCase() === 'STREAMING' ? presenceConfig.streamingUrl : undefined });
        index = (index + 1) % names.length;
      }, presenceConfig.interval);

      client.user.setStatus(presenceConfig.status);
    }

    await client.DBConnect();
    for (const [key, description] of [
      ['TEAM_INFO_CHANNEL_ID', 'team information messages'],
      ['HOUSE_INFO_CHANNEL_ID', 'house information messages'],
    ]) {
      const configured = key === 'HOUSE_INFO_CHANNEL_ID'
        ? client.config?.HOUSE_INFO_CHANNEL_ID || client.config?.HOUSE_NOTIFICATION_CHANNEL_ID
        : client.config?.[key];
      if (!/^\d{15,25}$/.test(String(configured || '').trim())) {
        client.logger.warn(`${key} is not configured; ${description} will not be published until it is set.`);
      }
    }
    const [teamSync, houseSync] = await Promise.all([
      syncAllTeamMessages(client),
      syncAllHouseMessages(client),
    ]);
    client.logger.info(`Message synchronization finished: ${teamSync.synchronized} teams, ${houseSync.synchronized} houses; ${teamSync.failed + houseSync.failed} failed.`);
    await registerSlashCommands(client);

    client.logger.info(`Bot logged in successfully! Username: ${client.user.tag} | ID: ${client.user.id}`);
  },
};
