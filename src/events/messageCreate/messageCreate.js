const cooldown = require('../../functions/cooldown');
const getPermissionName = require('../../functions/getPermissionName');
const { PREFIX: botPrefix } = require('../../../settings/config');
const { PermissionsBitField, ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, TextDisplayBuilder } = require('discord.js');
const BEV = require('@base/baseEvents');

/** @type {BEV.BaseEvent<"messageCreate">} */
module.exports = {
  name: 'messageCreate',
  target: 'client',
  once: false,

  async execute(client, message) {
    if (message.author.bot || !message.guild || !message.id) return;
    const prefix = botPrefix;
    let mentionprefix = new RegExp(`^(<@!?${client.user.id}>|${escapeRegex(prefix)})\\s*`);
    if (!mentionprefix.test(message.content)) return;
    const [, nprefix] = message.content.match(mentionprefix);
    const args = message.content.slice(nprefix.length).trim().split(/ +/);
    const cmd = args.shift().toLowerCase();
    if (cmd.length === 0) {
      if (nprefix.includes(client.user.id)) {
        const panel = new ContainerBuilder().setAccentColor(0x5865f2)
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## مرحبًا بك في ${client.user.username}\n\nبادئة الأوامر في **${message.guild.name}** هي \`${prefix}\`.\nللمساعدة، استخدم أمر المساعدة أو زر الدعم أدناه.`))
          .addActionRowComponents(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setURL(client.config.links.DiscordServer).setLabel('خادم الدعم').setStyle(ButtonStyle.Link),
            new ButtonBuilder().setURL(client.config.links.Devloper).setLabel('المطوّر').setStyle(ButtonStyle.Link)
          ));
        return message.channel.send({ components: [panel], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
      }
    }
    const command = client.commands.get(cmd) || client.commands.find(cmds => cmds.command.aliases && cmds.command.aliases.includes(cmd));
    if (!command) return;

    if (!command.command?.enabled) return;
    if (command.userPermissions && !message.member.permissions.has(PermissionsBitField.resolve(command.userPermissions))) {
      const needPerms = getPermissionName(new PermissionsBitField(command.userPermissions).bitfield);

      return client.embed(message, `**تحتاج إلى الصلاحيات التالية لاستخدام هذا الأمر:** ${needPerms.map(perm => `\`${perm}\``).join('، ')}`);
    } else if (command.botPermissions && !message.guild.members.me.permissions.has(PermissionsBitField.resolve(command.botPermissions))) {
      const needPerms = getPermissionName(new PermissionsBitField(command.botPermissions).bitfield);

      return client.embed(message, `**يحتاج البوت إلى الصلاحيات التالية لتشغيل الأمر \`${command.name}\`:** ${needPerms.map(perm => `\`${perm}\``).join('، ')}`);
    } else if (cooldown(message, command)) {
      const timeLeft = cooldown(message, command);
      if (timeLeft) {
        const timestamp = Math.floor(Date.now() / 1000 + timeLeft);
        const replies = [`**يمكنك استخدام هذا الأمر مجددًا <t:${timestamp}:R>.**`];

        const randomReply = replies[Math.floor(Math.random() * replies.length)];
        return message.reply({ content: randomReply }).then(msg => {
          setTimeout(() => {
            msg.delete();
          }, 3000);
        });
      }
    }
    if (command.category === 'OWNER' && !client.config.Owners.includes(message.author.id)) {
      return client.embed(message, 'هذا الأمر مخصص لمالكي البوت المحددين فقط.');
    } else {
      await client.errorHandler.safeExecute(() => command.msgExecute(client, message, args, nprefix), {
        kind: 'command',
        name: command.name,
      });
    }
  },
};

function escapeRegex(newprefix) {
  return newprefix.replace(/[.*+?^${}()|[\]\\]/g, `\\$&`);
}
