'use strict';

const { ActionRowBuilder, ContainerBuilder, MessageFlags, StringSelectMenuBuilder, TextDisplayBuilder } = require('discord.js');
const i18nManager = require('@base/i18n.js');
const BaseNexus = require('../Base/baseClient');
const { Logger } = require('../core/logger');
const { sendPanelFollowUp } = require('../core/interactionResponses');

class NEXUS extends BaseNexus {
  async handleHelpSystem(interaction, message) {
    const user = interaction?.user || interaction?.member?.user || message?.author;
    if (!user) return;
    if (interaction && !interaction.deferred && !interaction.replied) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const i18n = await i18nManager.getForUser(user.id);
    const categories = this.mcategories.filter(category => category !== 'dev');
    const emojis = { premium: '👑', admin: '🛠️', misc: '🔰', Settings: '⚙️', dev: '🧰' };
    const categoryNames = { premium: 'Premium', admin: 'Administration', misc: 'General', Settings: 'Settings', dev: 'Developer' };
    const select = new StringSelectMenuBuilder()
      .setCustomId('category_select')
      .setPlaceholder(i18n.t('help.selectCategory'))
      .addOptions(
        ...categories.map(category => ({
          label: `${emojis[category] || '📁'} ${categoryNames[category] || category}`.slice(0, 100),
          value: category,
          description: i18n.t('help.viewCategory', { category }).slice(0, 100),
        })),
        { label: 'Home', emoji: '🏠', value: 'home', description: i18n.t('help.home').slice(0, 100) }
      );
    const row = new ActionRowBuilder().addComponents(select);
    const uptime = `<t:${Math.floor((Date.now() - this.uptime) / 1000)}:R>`;
    const stats = `**Commands:** ${this.commands.size}\n**Servers:** ${this.guilds.cache.size}\n**Uptime:** ${uptime}\n**Latency:** ${this.ws.ping}ms`;
    const home = new ContainerBuilder().setAccentColor(0x5865f2)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`# ${this.user.username} Help\n\n${i18n.t('help.description')}\n\n## Statistics\n${stats}`))
      .addActionRowComponents(row);
    let panelMessage;
    if (interaction) {
      panelMessage = await sendPanelFollowUp(interaction, { components: [home], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, allowedMentions: { parse: [] } }, 'Preparing the help panel.');
    } else {
      panelMessage = await message.channel.send({ components: [home], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
    }

    const collector = panelMessage.createMessageComponentCollector({ time: 60_000 });
    collector.on('collect', component => this.errorHandler.safeExecute(async () => {
      if (component.user.id !== user.id) {
          return component.reply({ content: i18n.t('help.notYourInteraction'), flags: MessageFlags.Ephemeral });
      }
      const category = component.values[0];
      let view = home;
      if (category !== 'home') {
        const entries = this.commands.filter(command => command.category === category).map(command => {
          const translated = i18n.t(`commands.${command.name}.description`);
          const description = translated === `commands.${command.name}.description` ? command.description : translated;
          const aliases = command.command?.aliases?.length ? `\n- Aliases: \`${command.command.aliases.join('`, `')}\`` : '';
          const options = command.options?.length ? `\n- Options: ${command.options.map(option => `\`${option.name}\``).join(', ')}` : '';
          return `- **/${command.name}** — ${description}${aliases}${options}`;
        });
        const body = entries.length ? entries.join('\n') : i18n.t('help.noCommands');
        view = new ContainerBuilder().setAccentColor(0x5865f2)
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(`# ${emojis[category] || '📁'} ${categoryNames[category] || category} — Commands\n\n${body}`))
          .addActionRowComponents(row);
      }
      await component.update({ components: [view], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
    }, { kind: 'component', name: 'help category selector', interaction: component }));
    collector.on('end', async () => {
      const disabled = new StringSelectMenuBuilder().setCustomId('category_select').setPlaceholder(i18n.t('help.selectCategory')).setDisabled(true).addOptions({ label: 'Menu expired', value: 'home' });
      const closed = new ContainerBuilder().setAccentColor(0x5865f2)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent('# Help\n\nThis menu expired. Run the help command again.'))
        .addActionRowComponents(new ActionRowBuilder().addComponents(disabled));
      await panelMessage.edit({ components: [closed], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }).catch(error => {
        Logger.warn('Could not close the expired help panel:', error);
      });
    });
  }
}

module.exports = NEXUS;
