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
    const emojis = { premium: '👑', admin: '🛠️', misc: '🔰', Settings: '⚙️' };
    const categoryNames = { premium: 'مميز', admin: 'إدارة', misc: 'عام', Settings: 'الإعدادات' };
    const select = new StringSelectMenuBuilder()
      .setCustomId('category_select')
      .setPlaceholder(i18n.t('help.selectCategory'))
      .addOptions(
        ...categories.map(category => ({
          label: `${emojis[category] || '📁'} ${categoryNames[category] || category}`.slice(0, 100),
          value: category,
          description: i18n.t('help.viewCategory', { category }).slice(0, 100),
        })),
        { label: 'الرئيسية', emoji: '🏠', value: 'home', description: i18n.t('help.home').slice(0, 100) }
      );
    const row = new ActionRowBuilder().addComponents(select);
    const uptime = `<t:${Math.floor((Date.now() - this.uptime) / 1000)}:R>`;
    const stats = `**الأوامر:** ${this.commands.size}\n**السيرفرات:** ${this.guilds.cache.size}\n**مدة التشغيل:** ${uptime}\n**زمن الاستجابة:** ${this.ws.ping}ms`;
    const home = new ContainerBuilder().setAccentColor(0x5865f2)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`# مساعدة ${this.user.username}\n\n${i18n.t('help.description')}\n\n## الإحصائيات\n${stats}`))
      .addActionRowComponents(row);
    let panelMessage;
    if (interaction) {
      panelMessage = await sendPanelFollowUp(interaction, { components: [home], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, allowedMentions: { parse: [] } }, 'جارٍ تجهيز لوحة المساعدة.');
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
          const aliases = command.command?.aliases?.length ? `\n- الاختصارات: \`${command.command.aliases.join('`, `')}\`` : '';
          const options = command.options?.length ? `\n- الخيارات: ${command.options.map(option => `\`${option.name}\``).join('، ')}` : '';
          return `- **/${command.name}** — ${description}${aliases}${options}`;
        });
        const body = entries.length ? entries.join('\n') : i18n.t('help.noCommands');
        view = new ContainerBuilder().setAccentColor(0x5865f2)
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(`# ${emojis[category] || '📁'} ${categoryNames[category] || category} — الأوامر\n\n${body}`))
          .addActionRowComponents(row);
      }
      await component.update({ components: [view], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
    }, { kind: 'component', name: 'help category selector', interaction: component }));
    collector.on('end', async () => {
      const disabled = new StringSelectMenuBuilder().setCustomId('category_select').setPlaceholder(i18n.t('help.selectCategory')).setDisabled(true).addOptions({ label: 'انتهت صلاحية القائمة', value: 'home' });
      const closed = new ContainerBuilder().setAccentColor(0x5865f2)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent('# المساعدة\n\nانتهت صلاحية هذه القائمة. افتح أمر المساعدة مجددًا.'))
        .addActionRowComponents(new ActionRowBuilder().addComponents(disabled));
      await panelMessage.edit({ components: [closed], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }).catch(error => {
        Logger.warn('Could not close the expired help panel:', error);
      });
    });
  }
}

module.exports = NEXUS;
