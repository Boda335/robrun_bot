const { ApplicationCommandType } = require('discord.js');
const { Logger } = require('../../core/logger');
const i18nManager = require('@base/i18n.js');

/**
 * @type {import("../../Base/baseCommand")}
 */
module.exports = {
  name: 'help',
  description: 'View help and bot commands',
  cooldown: 10,
  category: 'misc',
  botPermissions: ['SendMessages'],
  userPermissions: ['SendMessages'],
  options: [],
  type: ApplicationCommandType.ChatInput,
  command: {
    enabled: false,
    aliases: ['helpme', 'commands', 'cmd'],
    minArgsCount: 0,
  },
  slashCommand: {
    enabled: false,
  },

  async msgExecute(client, message) {
    const i18n = await i18nManager.getForUser(message.author.id);
    try {
      await client.handleHelpSystem(null, message);
    } catch (error) {
      Logger.error(`An error occurred while executing the help command: ${error.message}`);
      message.reply({
        content: i18n.t('help.error', { error: error.message }),
      });
    }
  },

  async interactionExecute(client, interaction) {
    return client.handleHelpSystem(interaction);
  },

  async autocompleteExecute(client, interaction) {},
};
