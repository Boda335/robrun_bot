'use strict';

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, TextDisplayBuilder } = require('discord.js');
const { Logger } = require('../core/logger');
const { sendEphemeralError, sendPanelFollowUp } = require('../core/interactionResponses');

function pageText(page, index, total) {
  if (typeof page === 'string') return page;
  if (page?.toJSON) page = page.toJSON();
  const data = page?.data || page || {};
  const content = [data.title ? `# ${data.title}` : '', data.description || '', ...(data.fields || []).map(field => `**${field.name}**\n${field.value}`)].filter(Boolean).join('\n\n');
  return `${content || 'There is no information for this page.'}\n\n-# Page ${index + 1} of ${total}`;
}

function pageView(page, index, total, row) {
  const panel = new ContainerBuilder().setAccentColor(0x5865f2)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(pageText(page, index, total)));
  if (row) panel.addActionRowComponents(row);
  return panel;
}

async function swap_pages(interaction, pages) {
  const safePages = Array.isArray(pages) && pages.length ? pages : ['There are no pages to display.'];
  let currentPage = 0;
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Secondary).setCustomId('0').setLabel('First').setDisabled(true),
    new ButtonBuilder().setStyle(ButtonStyle.Secondary).setCustomId('1').setLabel('Previous').setDisabled(true),
    new ButtonBuilder().setStyle(ButtonStyle.Danger).setCustomId('2').setLabel('Close'),
    new ButtonBuilder().setStyle(ButtonStyle.Secondary).setCustomId('3').setLabel('Next').setDisabled(safePages.length < 2),
    new ButtonBuilder().setStyle(ButtonStyle.Secondary).setCustomId('4').setLabel('Last').setDisabled(safePages.length < 2),
  );
  const render = page => pageView(safePages[page], page, safePages.length, buttons);
  if (!interaction.deferred && !interaction.replied) await interaction.deferReply();
  const swapMessage = await sendPanelFollowUp(interaction, { components: [render(0)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }, 'Preparing the pages.');
  const collector = swapMessage.createMessageComponentCollector({ time: 120_000 });
  collector.on('collect', async component => {
    try {
      if (component.user.id !== interaction.user?.id) return await component.reply({ content: 'This menu is not for you.', flags: MessageFlags.Ephemeral });
      if (!component.isButton()) return await component.reply({ content: 'This action is invalid.', flags: MessageFlags.Ephemeral });
      await component.deferUpdate();
      if (component.customId === '2') return collector.stop('closed');
      if (component.customId === '0') currentPage = 0;
      else if (component.customId === '1') currentPage = (currentPage - 1 + safePages.length) % safePages.length;
      else if (component.customId === '3') currentPage = (currentPage + 1) % safePages.length;
      else if (component.customId === '4') currentPage = safePages.length - 1;
      buttons.components[0].setDisabled(currentPage === 0);
      buttons.components[1].setDisabled(safePages.length < 2);
      buttons.components[3].setDisabled(safePages.length < 2);
      buttons.components[4].setDisabled(currentPage === safePages.length - 1);
      await swapMessage.edit({ components: [render(currentPage)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
    } catch (error) {
      Logger.error(`Page selector failed [interaction=${component.id}, customId=${component.customId}]:`, error);
      try { await sendEphemeralError(component); }
      catch (responseError) { Logger.error('Could not acknowledge failed page selector interaction:', responseError); }
    }
  });
  collector.on('end', async () => {
    buttons.components.forEach(button => button.setDisabled(true));
    await swapMessage.edit({ components: [render(currentPage)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }).catch(error => {
      Logger.warn('Could not disable expired page selector controls:', error);
    });
  });
  return swapMessage;
}

module.exports = swap_pages;
