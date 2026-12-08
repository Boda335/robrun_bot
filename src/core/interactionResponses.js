'use strict';

const { ContainerBuilder, MessageFlags, TextDisplayBuilder } = require('discord.js');

const ERROR_TEXT = 'حدث خطأ أثناء تنفيذ العملية\n\nحاول مرة أخرى، وإذا استمرت المشكلة تواصل مع الإدارة.';

function isAcknowledged(interaction) {
  return Boolean(interaction?.deferred || interaction?.replied);
}

function errorPayload(ephemeral = true) {
  const container = new ContainerBuilder().setAccentColor(0xed4245)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`# تعذر إكمال الطلب\n\n${ERROR_TEXT}`));
  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2 | (ephemeral ? MessageFlags.Ephemeral : 0),
    allowedMentions: { parse: [] },
  };
}

async function sendEphemeralError(interaction) {
  if (!interaction) return false;
  if (interaction.isAutocomplete?.()) {
    await interaction.respond([]);
    return true;
  }
  const payload = errorPayload(true);
  if (interaction.deferred && interaction.isMessageComponent?.() && !interaction.isChatInputCommand?.() && !interaction.isModalSubmit?.()) {
    await interaction.followUp(payload);
  } else if (interaction.deferred) {
    await interaction.editReply(payload);
  } else if (interaction.replied) {
    await interaction.followUp(payload);
  } else {
    await interaction.reply(payload);
  }
  return true;
}

/**
 * Completes the deferred original response before creating a separate panel
 * follow-up. Discord treats a first follow-up after a deferred response as an
 * edit of @original for compatibility, so deleting @original would delete the
 * panel itself.
 */
async function sendPanelFollowUp(interaction, payload, confirmation = 'تم استلام طلبك، جارٍ تجهيز اللوحة.') {
  if (!isAcknowledged(interaction)) {
    throw new Error('A panel follow-up requires an acknowledged interaction.');
  }
  if (interaction.deferred && !interaction.replied) {
    await interaction.editReply({ content: confirmation, allowedMentions: { parse: [] } });
  }
  return interaction.followUp(payload);
}

module.exports = { ERROR_TEXT, isAcknowledged, errorPayload, sendEphemeralError, sendPanelFollowUp };
