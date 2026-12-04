'use strict';

const { LabelBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');

function nameModal(customId, title, value = '') {
  const input = new TextInputBuilder().setCustomId('team_name').setStyle(TextInputStyle.Short)
    .setRequired(true).setMinLength(2).setMaxLength(50);
  if (value) input.setValue(value);
  return new ModalBuilder().setCustomId(customId).setTitle(title)
    .addLabelComponents(new LabelBuilder().setLabel('Team Name').setTextInputComponent(input));
}

function financialModal(customId, kind) {
  const penalty = kind === 'penalty';
  const label = kind.startsWith('xp-') ? 'XP Amount' : kind === 'money' ? 'Money Amount' : 'Laundering Amount';
  const input = new TextInputBuilder().setCustomId(penalty ? 'penalty_description' : 'team_amount')
    .setStyle(penalty ? TextInputStyle.Paragraph : TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(penalty ? 500 : 32)
    .setPlaceholder(penalty ? 'Describe the violation clearly' : kind.startsWith('xp-') ? 'Example: 100' : 'Example: 500k or 1.5m');
  const modal = new ModalBuilder().setCustomId(customId)
    .setTitle(penalty ? 'Issue Team Penalty' : kind.startsWith('xp-') ? (kind === 'xp-add' ? 'Add Team XP' : 'Remove Team XP') : `Edit ${label}`)
    .addLabelComponents(new LabelBuilder().setLabel(penalty ? 'Violation Description' : label).setTextInputComponent(input));
  if (penalty) {
    const fine = new TextInputBuilder().setCustomId('penalty_fine_amount').setStyle(TextInputStyle.Short)
      .setRequired(true).setMaxLength(32).setPlaceholder('Examples: 500k, 1m, 1.5m');
    modal.addLabelComponents(new LabelBuilder().setLabel('Fine Amount').setTextInputComponent(fine));
  }
  return modal;
}

module.exports = { nameModal, financialModal };
