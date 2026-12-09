'use strict';

const { ContainerBuilder, MessageFlags, TextDisplayBuilder } = require('discord.js');
const { sendPanelFollowUp } = require('../../core/interactionResponses');
const { getTable } = require('../../core/databaseTables');
const { acquireHouseLock } = require('../../core/houseRegistration');
const {
  deleteRegisteredHouse,
  getHouseDeleteSessions,
  houseDeleteConfirmation,
  houseRevision,
  newHouseDeleteSession,
} = require('../../core/houseManagement');

function statusPanel(title, description, color = 0x5865f2) {
  return new ContainerBuilder().setAccentColor(color)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`# ${title}\n\n${description}`));
}

function v2Payload(panel, ephemeral = true) {
  return { components: [panel], flags: MessageFlags.IsComponentsV2 | (ephemeral ? MessageFlags.Ephemeral : 0), allowedMentions: { parse: [] } };
}

function containsCustomId(components, wanted) {
  return (components || []).some(component => {
    const value = typeof component?.toJSON === 'function' ? component.toJSON() : component;
    return (value?.customId || value?.custom_id || value?.data?.custom_id) === wanted || containsCustomId(value?.components, wanted);
  });
}

function isHousePanelMessage(client, interaction) {
  const message = interaction.message;
  const flags = Number(message?.flags?.bitfield ?? message?.flags ?? 0);
  return Boolean(
    message?.author?.id === client.user?.id &&
    (flags & MessageFlags.IsComponentsV2) !== 0 &&
    containsCustomId(message.components, 'house_register') &&
    containsCustomId(message.components, 'house_edit') &&
    containsCustomId(message.components, 'house_delete')
  );
}

function contextError(interaction) {
  if (!interaction.inGuild?.()) return 'تتوفر هذه الخدمة داخل الخادم فقط | This service is available in the server only.';
  return null;
}

function bilingualDeleteError(error) {
  const message = String(error?.message || '');
  if (/being updated/i.test(message)) return 'جارٍ تحديث المنزل. حاول مرة أخرى بعد قليل | The house is being updated. Please try again shortly.';
  if (/no longer exists|deleted during confirmation/i.test(message)) return 'لم يعد المنزل مسجلًا. لم يتم حذف أي سجل آخر | The house is no longer registered. No other record was deleted.';
  if (/changed|revision/i.test(message)) return 'تغيرت بيانات المنزل بعد فتح التأكيد. افتح التأكيد من جديد | The house changed after the confirmation opened. Start a new confirmation.';
  return 'تعذر حذف المنزل. لم يتم حذف أي سجل آخر. حاول مرة أخرى | The house could not be deleted. No other record was deleted. Please try again.';
}

function getLiveSession(client, interaction, token) {
  const error = contextError(interaction);
  if (error) return { error };
  const sessions = getHouseDeleteSessions();
  const session = sessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    if (session) sessions.delete(token);
    return { error: 'انتهت صلاحية جلسة الحذف. افتح لوحة المنازل مجددًا | This delete session expired. Reopen the House panel.' };
  }
  if (
    session.actorId !== interaction.user.id || session.ownerId !== interaction.user.id ||
    session.guildId !== interaction.guildId || session.channelId !== interaction.channelId ||
    session.messageId !== interaction.message?.id || interaction.message?.author?.id !== client.user?.id
  ) return { error: 'هذه الجلسة لا تخصك أو لم تعد متاحة | This delete session does not belong to you or is no longer available.' };
  return { session };
}

module.exports = {
  name: 'house_delete',
  customId: 'house_delete',
  enabled: true,
  botPermissions: [],
  userPermissions: [],

  async action(client, interaction) {
    const parts = String(interaction.customId || '').split(':');
    const action = parts[1] || 'open';
    const token = action === 'open' ? null : parts[2];

    if (action === 'open') {
      const error = contextError(interaction);
      if (error) return interaction.reply(v2Payload(statusPanel('حذف منزل | Delete House', error, 0xed4245)));
      if (!interaction.isButton?.() || !isHousePanelMessage(client, interaction)) {
        return interaction.reply(v2Payload(statusPanel('حذف منزل | Delete House', 'استخدم زر الحذف في لوحة المنازل الحالية | Use the Delete House button on the current House panel.', 0xed4245)));
      }

      const ownerId = interaction.user.id;
      const releaseLock = acquireHouseLock(ownerId);
      if (!releaseLock) return interaction.reply(v2Payload(statusPanel('حذف منزل | Delete House', 'جارٍ تحديث منزلك. حاول مرة أخرى بعد قليل | Your house is being updated. Please try again shortly.', 0xf1c40f)));
      let house;
      try {
        const houses = await getTable(client, 'houses');
        houses.cacheService?.delete(ownerId);
        house = await houses.get(ownerId);
        if (!house || String(house.ownerId || '') !== ownerId) {
          return interaction.reply(v2Payload(statusPanel('حذف منزل | Delete House', 'لا يوجد منزل مسجل باسمك | You do not have a registered house.', 0x95a5a6)));
        }
      } catch (caught) {
        client.logger.error(`Could not retrieve house for self-service deletion (owner=${ownerId}):`, caught);
        return interaction.reply(v2Payload(statusPanel('حذف منزل | Delete House', 'تعذر تحميل بيانات منزلك. حاول مرة أخرى | Could not load your house information. Please try again.', 0xed4245)));
      } finally {
        releaseLock();
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const session = newHouseDeleteSession(interaction, house);
      try {
        const message = await sendPanelFollowUp(interaction, {
          components: [houseDeleteConfirmation(house, session.token)],
          flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
          allowedMentions: { parse: [] },
        }, 'جارٍ تجهيز تأكيد الحذف | Preparing the deletion confirmation.');
        if (!message?.id || message.author?.id !== client.user.id || message.channelId !== interaction.channelId) {
          getHouseDeleteSessions().delete(session.token);
          throw new Error('The house deletion confirmation could not be verified.');
        }
        session.messageId = message.id;
      } catch (caught) {
        getHouseDeleteSessions().delete(session.token);
        client.logger.error(`Could not open house deletion confirmation (owner=${ownerId}):`, caught);
        return interaction.editReply(v2Payload(statusPanel('حذف منزل | Delete House', 'تعذر فتح تأكيد الحذف. حاول مرة أخرى | Could not open the deletion confirmation. Please try again.', 0xed4245)));
      }
      return;
    }

    const { session, error } = getLiveSession(client, interaction, token);
    if (error) return interaction.reply(v2Payload(statusPanel('حذف منزل | Delete House', error, 0xed4245)));
    if (session.processing) return interaction.reply(v2Payload(statusPanel('حذف منزل | Delete House', 'جارٍ تنفيذ الحذف بالفعل | This deletion is already being processed.', 0xf1c40f)));

    if (action === 'cancel' && interaction.isButton?.()) {
      if (!session.confirming) return interaction.reply(v2Payload(statusPanel('حذف منزل | Delete House', 'انتهت صلاحية التأكيد | This confirmation has expired.', 0xed4245)));
      getHouseDeleteSessions().delete(token);
      return interaction.update({
        components: [statusPanel('تم إلغاء الحذف | Deletion Canceled', 'لم يتم حذف منزلك | Your house was not deleted.', 0x95a5a6)],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] },
      });
    }

    if (action === 'confirm' && interaction.isButton?.()) {
      if (!session.confirming || session.ownerId !== interaction.user.id || !session.expectedRevision) {
        return interaction.reply(v2Payload(statusPanel('حذف منزل | Delete House', 'انتهت صلاحية التأكيد | This confirmation has expired.', 0xed4245)));
      }
      session.processing = true;
      await interaction.deferUpdate();
      try {
        const result = await deleteRegisteredHouse(client, interaction.user.id, session.expectedRevision);
        getHouseDeleteSessions().delete(token);
        const cleanupNote = result.messageCleanup.failed
          ? '\n\nتم حذف سجل المنزل، لكن تعذرت إزالة رسالة المعلومات العامة. يرجى مراجعتها يدويًا | The house record was deleted, but its public information message could not be removed. Please review it manually.'
          : '';
        return interaction.editReply({
          components: [statusPanel('تم حذف المنزل | House Deleted', `تم حذف سجل منزلك نهائيًا | Your house record was permanently deleted.${cleanupNote}`, result.messageCleanup.failed ? 0xf1c40f : 0x57f287)],
          flags: MessageFlags.IsComponentsV2,
          allowedMentions: { parse: [] },
        });
      } catch (caught) {
        session.processing = false;
        session.confirming = false;
        getHouseDeleteSessions().delete(token);
        client.logger.warn(`House self-service deletion was not completed (owner=${interaction.user.id}):`, caught);
        return interaction.editReply({
          components: [statusPanel('تعذر حذف المنزل | House Not Deleted', `${bilingualDeleteError(caught)}\n\nأعد فتح اللوحة لبدء تأكيد جديد | Reopen the panel to start a new confirmation.`, 0xed4245)],
          flags: MessageFlags.IsComponentsV2,
          allowedMentions: { parse: [] },
        });
      }
    }

    return interaction.reply(v2Payload(statusPanel('حذف منزل | Delete House', 'هذا الإجراء غير صالح أو انتهت صلاحيته | This action is invalid or has expired.', 0xed4245)));
  },
};
