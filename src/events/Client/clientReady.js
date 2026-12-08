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
    const [teamSync, houseSync] = await Promise.allSettled([
      syncAllTeamMessages(client),
      syncAllHouseMessages(client),
    ]);
    if (teamSync.status === 'fulfilled') {
      const result = teamSync.value;
      client.logger.info(`Team information synchronization finished: ${result.synchronized} updated, ${result.cleaned || 0} stale messages cleaned, ${result.failed} failed.`);
    } else client.logger.error('Team information synchronization failed:', teamSync.reason);
    if (houseSync.status === 'fulfilled') {
      const result = houseSync.value;
      client.logger.info(`House information synchronization finished: ${result.synchronized} updated, ${result.failed} failed.`);
    } else client.logger.error('House information synchronization failed:', houseSync.reason);
    await registerSlashCommands(client);

    client.logger.info(`Bot logged in successfully! Username: ${client.user.tag} | ID: ${client.user.id}`);
  },
};
