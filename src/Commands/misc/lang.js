'use strict';

const { ActionRowBuilder, ApplicationCommandType, ContainerBuilder, MessageFlags, StringSelectMenuBuilder, TextDisplayBuilder } = require('discord.js');
const i18nManager = require('@base/i18n.js');
const { sendPanelFollowUp } = require('../../core/interactionResponses');

function languageOptions() {
  return i18nManager.getAvailableLanguages().slice(0, 25).map(item => ({ label: `${item.flag || ''} ${item.name}`.trim(), value: item.lang, description: item.short }));
}
function languagePanel(userId, i18n) {
  const menu = new StringSelectMenuBuilder().setCustomId(`lang_select:${userId}`).setPlaceholder(i18n.t('lang.choose')).addOptions(languageOptions());
  return new ContainerBuilder().setAccentColor(0x5865f2)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`# ${i18n.t('lang.title')}\n\n${i18n.t('lang.description')}`))
    .addActionRowComponents(new ActionRowBuilder().addComponents(menu));
}
function textPanel(text, color = 0x5865f2) {
  return new ContainerBuilder().setAccentColor(color).addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

module.exports = {
  name: 'lang',
  description: 'Change your preferred language',
  cooldown: 3,
  category: 'misc',
  botPermissions: ['SendMessages'],
  userPermissions: ['SendMessages'],
  options: [],
  type: ApplicationCommandType.ChatInput,
  command: { enabled: false, aliases: ['language'], minArgsCount: 0 },
  slashCommand: { enabled: false, ephemeral: true },

  async change(client, userId, requested) {
    const current = await i18nManager.getForUser(userId);
    const info = i18nManager.getAvailableLanguages().find(item => item.lang === requested);
    if (!info) return current.t('lang.invalid', { languages: i18nManager.getAvailableLanguages().map(item => `${item.flag} ${item.short}`).join(' , ') });
    await i18nManager.setUserLanguage(userId, requested);
    return i18nManager.get(requested).t('lang.changed', { language: `${info.flag} ${info.name}` });
  },

  async msgExecute(client, message, args) {
    const requested = String(args?.[0] || '').toLowerCase();
    if (!requested) {
      const i18n = await i18nManager.getForUser(message.author.id);
      return message.channel.send({ components: [languagePanel(message.author.id, i18n)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
    }
    return message.channel.send({ components: [textPanel(await module.exports.change(client, message.author.id, requested))], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  },

  async interactionExecute(client, interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const i18n = await i18nManager.getForUser(interaction.user.id);
    await sendPanelFollowUp(interaction, { components: [languagePanel(interaction.user.id, i18n)], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, allowedMentions: { parse: [] } }, 'Preparing language settings.');
  },

  async componentExecute(client, interaction) {
    const [, ownerId] = String(interaction.customId).split(':');
    if (interaction.user.id !== ownerId) return interaction.reply({ content: 'This menu is not for you.', flags: MessageFlags.Ephemeral });
    const content = await module.exports.change(client, ownerId, interaction.values[0]);
    await interaction.update({ components: [textPanel(`# Language Settings\n\n${content}`, 0x57f287)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  },

  autocompleteExecute: () => {},
};
