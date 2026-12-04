const cooldown = require('../../functions/cooldown');
const getPermissionName = require('../../functions/getPermissionName');
const handleInteraction = require('../../functions/handleInteraction');
const { emoji } = require('../../../settings/config');
const { ApplicationCommandOptionType, PermissionsBitField } = require('discord.js');
const BEV = require('@base/baseEvents');
const { Logger } = require('../../core/logger');
const { isAcknowledged, sendEphemeralError } = require('../../core/interactionResponses');

async function ensureAcknowledged(client, interaction, label) {
  if (isAcknowledged(interaction)) return;
  client.errorHandler.report(`${label} completed without acknowledging interaction [type=${interaction.type}, id=${interaction.id}, user=${interaction.user?.id || 'unknown'}, guild=${interaction.guildId || 'DM'}, channel=${interaction.channelId || 'unknown'}]`);
  try {
    await sendEphemeralError(interaction);
  } catch (error) {
    Logger.error(`Failed to acknowledge interaction after ${label} [type=${interaction.type}, id=${interaction.id}, command=${interaction.commandName || interaction.customId || 'unknown'}]:`, error);
  }
}

/** @type {BEV.BaseEvent<"interactionCreate">} */
module.exports = {
  name: 'interactionCreate',
  target: 'client',
  once: false,
  async execute(client, interaction) {
    if (interaction.isAutocomplete()) {
      const cmd = client.commands.get(interaction.commandName);
      if (!cmd || typeof cmd.autocompleteExecute !== 'function') {
        await interaction.respond([]);
        return;
      }

      await client.errorHandler.safeExecute(() => cmd.autocompleteExecute(client, interaction), {
        kind: 'autocomplete', name: cmd.name, interaction,
      });
      await ensureAcknowledged(client, interaction, `autocomplete "${cmd.name}"`);
      return;
    }
    if (interaction.isChatInputCommand()) {
      const cmd = client.commands.get(interaction.commandName);
      if (!cmd) {
        await client.embed(interaction, `${emoji.ERROR} Command \`${interaction.commandName}\` was not found.`);
        await ensureAcknowledged(client, interaction, `unknown command "${interaction.commandName}"`);
        return;
      }

      const isCriticalPanelCommand = ['sell', 'house-panel', 'team'].includes(cmd.name);
      const trace = stage => {
        if (isCriticalPanelCommand) Logger.info(`[interaction-trace] /${cmd.name} ${stage} (interaction=${interaction.id})`);
      };
      trace('command received by router');

      const args = [];
      for (let option of interaction.options.data) {
        if (option.type === ApplicationCommandOptionType.Subcommand) {
          if (option.name) args.push(option.name);
          option.options?.forEach(x => {
            if (x.value) args.push(x.value);
          });
        } else if (option.value) args.push(option.value);
      }

      if (cmd) {
        if (cmd.category === 'OWNER' && !client.config.Owners.includes(interaction.user.id)) {
          trace('permission validation failed: owner-only command');
          await client.embed(interaction, 'This command is restricted to configured bot owners.');
          return;
        }
        // dmonly=true / userInstall=true -> command must be run in a DM with the bot, never in a guild
        // both false/undefined -> command must be run in a guild, never in a DM
        const isDmOnly = cmd.dmonly || cmd.userInstall;
        if (isDmOnly && interaction.guild) {
          trace('permission validation failed: command is DM-only');
          await client.embed(interaction, 'This command is only available in direct messages.');
          return;
        } else if (!isDmOnly && !interaction.guild) {
          trace('permission validation failed: command is guild-only');
          await client.embed(interaction, 'This command is only available in a server.');
          return;
        } else if (interaction.guild && interaction.member && !interaction.member.permissions.has(cmd.userPermissions)) {
          trace('permission validation failed: invoking member lacks required permissions');
          const needPerms = getPermissionName(new PermissionsBitField(cmd.userPermissions).bitfield);
          await client.embed(interaction, `**You need the following permissions to use this command:** ${needPerms.map(p => `\`${p}\``).join(', ')}`);
          return;
        } else if (interaction.guild && interaction.guild.members.me && !interaction.guild.members.me.permissions.has(cmd.botPermissions)) {
          trace('permission validation failed: bot lacks required permissions');
          const needPerms = getPermissionName(new PermissionsBitField(cmd.botPermissions).bitfield);
          await client.embed(interaction, `**The bot needs the following permissions:** ${needPerms.map(p => `\`${p}\``).join(', ')}`);
          return;
        } else if (cooldown(interaction, cmd)) {
          const timeLeft = cooldown(interaction, cmd);
          if (timeLeft) {
            trace(`cooldown active (${timeLeft.toFixed(1)} seconds remaining)`);
            const timestamp = Math.floor(Date.now() / 1000 + timeLeft);
            const replies = [`**You can use this command again <t:${timestamp}:R>.**`];

            const randomReply = replies[Math.floor(Math.random() * replies.length)];
            return interaction.reply({
              content: randomReply,
              flags: require('discord.js').MessageFlags.Ephemeral,
            });
          }
        } else {
          trace('dispatcher permission validation completed');
          await client.errorHandler.safeExecute(() => cmd.interactionExecute(client, interaction, args), {
            kind: 'command',
            name: cmd.name,
            interaction,
          });
          await ensureAcknowledged(client, interaction, `command "${cmd.name}"`);
        }
      }
    }
    if (interaction.isButton() || interaction.isModalSubmit() || interaction.isAnySelectMenu()) {
      // These collector-driven views acknowledge their own controls.
      if (interaction.customId === 'category_select' || /^[0-4]$/.test(interaction.customId || '')) return;
      const parts = interaction.customId?.split('_');
      await client.errorHandler.safeExecute(() => handleInteraction(client, interaction, parts), {
        kind: 'component',
        name: interaction.customId,
        interaction,
      });
      await ensureAcknowledged(client, interaction, `component "${interaction.customId}"`);
    }
  },
};
