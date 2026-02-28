require('dotenv').config();
const fs = require('fs');
const path = require('path');

const {
  Client,
  GatewayIntentBits,
  Partials,
  SlashCommandBuilder,
  Routes,
  REST,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  EmbedBuilder,
  AttachmentBuilder,
} = require('discord.js');

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
  partials: [Partials.Channel],
});

// =======================
// CONFIG: imagem local no embed
// =======================
const EMBED_FILE_NAME = 'img.png';
// Assumindo img.png na MESMA pasta do index.js:
const EMBED_FILE_PATH = path.join(__dirname, EMBED_FILE_NAME);

// Se você tiver img.png em /assets, troque por:
// const EMBED_FILE_PATH = path.join(__dirname, 'assets', EMBED_FILE_NAME);

// Embed "limpo": apenas imagem grande
function buildEmbedPayload() {
  const embed = new EmbedBuilder()
    .setImage(`attachment://${EMBED_FILE_NAME}`)
    .setTimestamp();

  const file = new AttachmentBuilder(EMBED_FILE_PATH, { name: EMBED_FILE_NAME });

  return { embeds: [embed], files: [file] };
}

/**
 * Responde/atualiza mantendo o painel em UMA mensagem:
 * - Botão => update() (edita a mensagem)
 * - Slash/Modal => reply()
 */
async function respond(interaction, extra = {}) {
  const payload = buildEmbedPayload();

  if (interaction.isButton()) {
    return interaction.update({
      ...payload,
      ...extra,
    });
  }

  return interaction.reply({
    ...payload,
    ...extra,
  });
}

// =======================
// Persistência simples (JSON)
// =======================
const DB_PATH = path.join(__dirname, 'roles.json');

/**
 * Formato:
 * {
 *   "userId": ["roleId1", "roleId2", ...]
 * }
 */
function loadDB() {
  try {
    if (!fs.existsSync(DB_PATH)) fs.writeFileSync(DB_PATH, JSON.stringify({}, null, 2));
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    return JSON.parse(raw || '{}');
  } catch (e) {
    console.error('Erro ao carregar roles.json:', e);
    return {};
  }
}

function saveDB(db) {
  try {
    fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
  } catch (e) {
    console.error('Erro ao salvar roles.json:', e);
  }
}

let db = loadDB();

function ensureUser(userId) {
  if (!db[userId]) db[userId] = [];
}

function addRoleToUser(userId, roleId) {
  ensureUser(userId);
  if (!db[userId].includes(roleId)) db[userId].push(roleId);
  saveDB(db);
}

function removeRoleFromUser(userId, roleId) {
  ensureUser(userId);
  db[userId] = db[userId].filter((id) => id !== roleId);
  saveDB(db);
}

function getUserRoleIds(userId) {
  ensureUser(userId);
  return db[userId];
}

// =======================
// Utils
// =======================
function isHexColor(input) {
  return /^#?[0-9A-Fa-f]{6}$/.test(input);
}

function normalizeHex(input) {
  if (!input) return null;
  return input.startsWith('#') ? input : `#${input}`;
}

function parseMemberId(input) {
  const match = input.trim().match(/^<@!?(\d+)>$|^(\d+)$/);
  if (!match) return null;
  return match[1] || match[2] || null;
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function safeLabel(text, max = 80) {
  if (!text) return 'Cargo';
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function assertUserOwnsRole(interaction, roleId) {
  const roleIds = getUserRoleIds(interaction.user.id);
  return roleIds.includes(roleId);
}

// posicionar cargo acima de "Members"
async function placeRoleAboveMembers(guild, role) {
  const membersRole = guild.roles.cache.find((r) => r.name === 'Members');
  if (!membersRole) return { ok: false, reason: 'Cargo "Members" não encontrado.' };

  try {
    await role.setPosition(membersRole.position + 1);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: 'Sem permissão/hierarquia para mover o cargo.' };
  }
}

// =======================
// READY
// =======================
client.once('clientReady', () => {
  console.log(`Bot online como ${client.user.tag}`);
});

// =======================
// SLASH COMMAND REGISTER
// =======================
const commands = [
  new SlashCommandBuilder()
    .setName('painel')
    .setDescription('Abre seu painel de gerenciamento de cargos')
    .toJSON(),
];

const rest = new REST({ version: '10' }).setToken(process.env.TOKEN);

(async () => {
  try {
    await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: commands });
    console.log('Comandos registrados!');
  } catch (error) {
    console.error(error);
  }
})();

// =======================
// UI Builders
// =======================
function buildMainPanel() {
  const btnCreate = new ButtonBuilder()
    .setCustomId('criarCargo')
    .setLabel('Criar cargo')
    .setStyle(ButtonStyle.Primary);

  const btnManage = new ButtonBuilder()
    .setCustomId('meusCargos')
    .setLabel('Meus cargos')
    .setStyle(ButtonStyle.Secondary);

  return new ActionRowBuilder().addComponents(btnCreate, btnManage);
}

function buildRolesListPanel(userId, guild) {
  const roleIds = getUserRoleIds(userId);

  const existingRoles = roleIds
    .map((rid) => guild.roles.cache.get(rid))
    .filter(Boolean);

  const missingRoleIds = roleIds.filter((rid) => !guild.roles.cache.get(rid));
  if (missingRoleIds.length) {
    for (const rid of missingRoleIds) removeRoleFromUser(userId, rid);
  }

  const buttons = existingRoles.slice(0, 20).map((role) => {
    const count = role.members?.size ?? 0;
    const label = safeLabel(`${role.name} (${count})`);
    return new ButtonBuilder()
      .setCustomId(`abrirCargo:${role.id}`)
      .setLabel(label)
      .setStyle(ButtonStyle.Secondary);
  });

  const rows = [];
  for (const group of chunk(buttons, 5)) rows.push(new ActionRowBuilder().addComponents(...group));

  rows.push(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('voltarPainel').setLabel('Voltar').setStyle(ButtonStyle.Danger)
    )
  );

  return { existingRoles, rows };
}

function buildRoleManagePanel(roleId) {
  const btnList = new ButtonBuilder()
    .setCustomId(`listarMembros:${roleId}`)
    .setLabel('Ver membros')
    .setStyle(ButtonStyle.Secondary);

  const btnColor = new ButtonBuilder()
    .setCustomId(`mudarCor:${roleId}`)
    .setLabel('Mudar cor')
    .setStyle(ButtonStyle.Primary);

  const btnRename = new ButtonBuilder()
    .setCustomId(`renomearCargo:${roleId}`)
    .setLabel('Renomear')
    .setStyle(ButtonStyle.Secondary);

  const btnAdd = new ButtonBuilder()
    .setCustomId(`addMembro:${roleId}`)
    .setLabel('Adicionar membro')
    .setStyle(ButtonStyle.Success);

  const btnRemove = new ButtonBuilder()
    .setCustomId(`removerMembro:${roleId}`)
    .setLabel('Remover membro')
    .setStyle(ButtonStyle.Danger);

  const btnDelete = new ButtonBuilder()
    .setCustomId(`deletarCargo:${roleId}`)
    .setLabel('Deletar cargo')
    .setStyle(ButtonStyle.Danger);

  const btnBack = new ButtonBuilder()
    .setCustomId('meusCargos')
    .setLabel('Voltar')
    .setStyle(ButtonStyle.Secondary);

  const row1 = new ActionRowBuilder().addComponents(btnList, btnColor, btnRename);
  const row2 = new ActionRowBuilder().addComponents(btnAdd, btnRemove, btnDelete, btnBack);

  return [row1, row2];
}

// =======================
// INTERACTIONS
// =======================
client.on('interactionCreate', async (interaction) => {
  try {
    // ---- Slash ----
    if (interaction.isChatInputCommand() && interaction.commandName === 'painel') {
      await respond(interaction, {
        components: [buildMainPanel()],
        ephemeral: true,
      });
      return;
    }

    // ---- Buttons ----
    if (interaction.isButton()) {
      const { customId } = interaction;

      if (customId === 'voltarPainel') {
        await respond(interaction, {
          components: [buildMainPanel()],
        });
        return;
      }

      if (customId === 'meusCargos') {
        db = loadDB();
        const { existingRoles, rows } = buildRolesListPanel(interaction.user.id, interaction.guild);

        if (existingRoles.length === 0) {
          await respond(interaction, {
            components: [buildMainPanel()],
          });
          return;
        }

        await respond(interaction, { components: rows });
        return;
      }

      if (customId === 'criarCargo') {
        const modal = new ModalBuilder().setCustomId('modalCargo').setTitle('Criar Cargo');

        const nomeInput = new TextInputBuilder()
          .setCustomId('nomeCargo')
          .setLabel('Nome do Cargo')
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        const corInput = new TextInputBuilder()
          .setCustomId('corCargo')
          .setLabel('Cor (Hex, ex: #FF0000)')
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        modal.addComponents(
          new ActionRowBuilder().addComponents(nomeInput),
          new ActionRowBuilder().addComponents(corInput)
        );

        await interaction.showModal(modal);
        return;
      }

      if (customId.startsWith('abrirCargo:')) {
        const roleId = customId.split(':')[1];
        const role = interaction.guild.roles.cache.get(roleId);

        if (!role) {
          removeRoleFromUser(interaction.user.id, roleId);
          await respond(interaction, { components: [buildMainPanel()] });
          return;
        }

        if (!assertUserOwnsRole(interaction, roleId)) {
          await respond(interaction, { components: [buildMainPanel()] });
          return;
        }

        await respond(interaction, {
          components: buildRoleManagePanel(roleId),
        });
        return;
      }

      if (customId.startsWith('listarMembros:')) {
        // Mantém o painel (não muda tela), só mostra lista em uma nova reply ephemeral
        const roleId = customId.split(':')[1];
        const role = interaction.guild.roles.cache.get(roleId);

        if (!role || !assertUserOwnsRole(interaction, roleId)) {
          await interaction.followUp({
            ...buildEmbedPayload(),
            ephemeral: true,
          });
          return;
        }

        const members = role.members.map((m) => `${m.user.tag} (${m.id})`);
        const preview = members.slice(0, 25);

        const desc =
          members.length === 0
            ? `Ninguém está com o cargo **${role.name}**.`
            : `Membros com **${role.name}** (${members.length}):\n- ${preview.join('\n- ')}${
                members.length > preview.length ? `\n...e mais ${members.length - preview.length}` : ''
              }`;

        await interaction.followUp({
          ...buildEmbedPayload(),
          content: desc,
          ephemeral: true,
        });
        return;
      }

      if (customId.startsWith('addMembro:')) {
        const roleId = customId.split(':')[1];
        const role = interaction.guild.roles.cache.get(roleId);

        if (!role || !assertUserOwnsRole(interaction, roleId)) {
          await interaction.followUp({
            ...buildEmbedPayload(),
            ephemeral: true,
          });
          return;
        }

        const modal = new ModalBuilder().setCustomId(`modalAdd:${roleId}`).setTitle('Adicionar membro');

        const input = new TextInputBuilder()
          .setCustomId('membro')
          .setLabel('ID do membro ou @menção')
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        modal.addComponents(new ActionRowBuilder().addComponents(input));
        await interaction.showModal(modal);
        return;
      }

      if (customId.startsWith('removerMembro:')) {
        const roleId = customId.split(':')[1];
        const role = interaction.guild.roles.cache.get(roleId);

        if (!role || !assertUserOwnsRole(interaction, roleId)) {
          await interaction.followUp({
            ...buildEmbedPayload(),
            ephemeral: true,
          });
          return;
        }

        const modal = new ModalBuilder().setCustomId(`modalRemove:${roleId}`).setTitle('Remover membro');

        const input = new TextInputBuilder()
          .setCustomId('membro')
          .setLabel('ID do membro ou @menção')
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        modal.addComponents(new ActionRowBuilder().addComponents(input));
        await interaction.showModal(modal);
        return;
      }

      if (customId.startsWith('mudarCor:')) {
        const roleId = customId.split(':')[1];
        const role = interaction.guild.roles.cache.get(roleId);

        if (!role || !assertUserOwnsRole(interaction, roleId)) {
          await interaction.followUp({
            ...buildEmbedPayload(),
            ephemeral: true,
          });
          return;
        }

        const modal = new ModalBuilder().setCustomId(`modalCor:${roleId}`).setTitle('Mudar cor do cargo');

        const input = new TextInputBuilder()
          .setCustomId('cor')
          .setLabel('Nova cor HEX (ex: #00FFAA)')
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        modal.addComponents(new ActionRowBuilder().addComponents(input));
        await interaction.showModal(modal);
        return;
      }

      if (customId.startsWith('renomearCargo:')) {
        const roleId = customId.split(':')[1];
        const role = interaction.guild.roles.cache.get(roleId);

        if (!role || !assertUserOwnsRole(interaction, roleId)) {
          await interaction.followUp({
            ...buildEmbedPayload(),
            ephemeral: true,
          });
          return;
        }

        const modal = new ModalBuilder().setCustomId(`modalRename:${roleId}`).setTitle('Renomear cargo');

        const input = new TextInputBuilder()
          .setCustomId('nome')
          .setLabel('Novo nome do cargo')
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        modal.addComponents(new ActionRowBuilder().addComponents(input));
        await interaction.showModal(modal);
        return;
      }

      if (customId.startsWith('deletarCargo:')) {
        const roleId = customId.split(':')[1];
        const role = interaction.guild.roles.cache.get(roleId);

        if (!role || !assertUserOwnsRole(interaction, roleId)) {
          await respond(interaction, { components: [buildMainPanel()] });
          return;
        }

        const confirm = new ButtonBuilder()
          .setCustomId(`confirmDelete:${roleId}`)
          .setLabel('CONFIRMAR delete')
          .setStyle(ButtonStyle.Danger);

        const cancel = new ButtonBuilder()
          .setCustomId(`abrirCargo:${roleId}`)
          .setLabel('Cancelar')
          .setStyle(ButtonStyle.Secondary);

        await respond(interaction, {
          components: [new ActionRowBuilder().addComponents(confirm, cancel)],
        });
        return;
      }

      if (customId.startsWith('confirmDelete:')) {
        const roleId = customId.split(':')[1];
        const role = interaction.guild.roles.cache.get(roleId);

        if (!assertUserOwnsRole(interaction, roleId)) {
          await respond(interaction, { components: [buildMainPanel()] });
          return;
        }

        try {
          if (role) await role.delete(`Cargo deletado por ${interaction.user.tag}`);
        } catch (e) {
          await interaction.followUp({
            ...buildEmbedPayload(),
            content: 'Não consegui deletar. Verifique hierarquia e **Manage Roles**.',
            ephemeral: true,
          });
          return;
        } finally {
          removeRoleFromUser(interaction.user.id, roleId);
        }

        await respond(interaction, {
          components: [buildMainPanel()],
        });
        return;
      }
    }

    // ---- Modals ----
    if (interaction.isModalSubmit()) {
      // Criar cargo
      if (interaction.customId === 'modalCargo') {
        const nome = interaction.fields.getTextInputValue('nomeCargo').trim();
        const corRaw = interaction.fields.getTextInputValue('corCargo').trim();
        const cor = normalizeHex(corRaw);

        if (!nome) {
          await respond(interaction, { ephemeral: true });
          return;
        }
        if (!isHexColor(cor)) {
          await respond(interaction, { ephemeral: true });
          return;
        }

        try {
          const role = await interaction.guild.roles.create({
            name: nome,
            color: cor,
            hoist: true, // mostrar separadamente
            reason: `Cargo criado por ${interaction.user.tag}`,
          });

          await placeRoleAboveMembers(interaction.guild, role);

          addRoleToUser(interaction.user.id, role.id);

          await respond(interaction, {
            components: [buildMainPanel()],
            ephemeral: true,
          });
          return;
        } catch (e) {
          console.error(e);
          await respond(interaction, { ephemeral: true });
          return;
        }
      }

      // Add membro
      if (interaction.customId.startsWith('modalAdd:')) {
        const roleId = interaction.customId.split(':')[1];
        const role = interaction.guild.roles.cache.get(roleId);

        if (!role || !assertUserOwnsRole(interaction, roleId)) {
          await respond(interaction, { ephemeral: true });
          return;
        }

        const raw = interaction.fields.getTextInputValue('membro');
        const memberId = parseMemberId(raw);

        if (!memberId) {
          await respond(interaction, { ephemeral: true });
          return;
        }

        try {
          const member = await interaction.guild.members.fetch(memberId);
          await member.roles.add(roleId);

          await respond(interaction, { ephemeral: true });
          return;
        } catch (e) {
          await respond(interaction, { ephemeral: true });
          return;
        }
      }

      // Remove membro
      if (interaction.customId.startsWith('modalRemove:')) {
        const roleId = interaction.customId.split(':')[1];
        const role = interaction.guild.roles.cache.get(roleId);

        if (!role || !assertUserOwnsRole(interaction, roleId)) {
          await respond(interaction, { ephemeral: true });
          return;
        }

        const raw = interaction.fields.getTextInputValue('membro');
        const memberId = parseMemberId(raw);

        if (!memberId) {
          await respond(interaction, { ephemeral: true });
          return;
        }

        try {
          const member = await interaction.guild.members.fetch(memberId);
          await member.roles.remove(roleId);

          await respond(interaction, { ephemeral: true });
          return;
        } catch (e) {
          await respond(interaction, { ephemeral: true });
          return;
        }
      }

      // Mudar cor
      if (interaction.customId.startsWith('modalCor:')) {
        const roleId = interaction.customId.split(':')[1];
        const role = interaction.guild.roles.cache.get(roleId);

        if (!role || !assertUserOwnsRole(interaction, roleId)) {
          await respond(interaction, { ephemeral: true });
          return;
        }

        const corRaw = interaction.fields.getTextInputValue('cor').trim();
        const cor = normalizeHex(corRaw);

        if (!isHexColor(cor)) {
          await respond(interaction, { ephemeral: true });
          return;
        }

        try {
          await role.edit({ color: cor }, `Cor alterada por ${interaction.user.tag}`);
          await respond(interaction, { ephemeral: true });
          return;
        } catch (e) {
          await respond(interaction, { ephemeral: true });
          return;
        }
      }

      // Renomear
      if (interaction.customId.startsWith('modalRename:')) {
        const roleId = interaction.customId.split(':')[1];
        const role = interaction.guild.roles.cache.get(roleId);

        if (!role || !assertUserOwnsRole(interaction, roleId)) {
          await respond(interaction, { ephemeral: true });
          return;
        }

        const novoNome = interaction.fields.getTextInputValue('nome').trim();
        if (!novoNome) {
          await respond(interaction, { ephemeral: true });
          return;
        }

        try {
          await role.edit({ name: novoNome }, `Nome alterado por ${interaction.user.tag}`);
          await respond(interaction, { ephemeral: true });
          return;
        } catch (e) {
          await respond(interaction, { ephemeral: true });
          return;
        }
      }
    }
  } catch (err) {
    console.error('Erro geral em interactionCreate:', err);
    if (interaction.isRepliable()) {
      try {
        await interaction.reply({
          ...buildEmbedPayload(),
          ephemeral: true,
        });
      } catch (_) {}
    }
  }
});

client.login(process.env.TOKEN);