'use strict';

const { getTable } = require('../src/core/databaseTables');
const { createTeam, changeXp, deleteTeam, getTeam, listTeams } = require('../src/core/teamManagement');
const { syncTeamMessage } = require('../src/core/teamMessages');
const { GoodDB, MongoDBDriver: RealMongoDBDriver } = require('good.db');

class MongoDBDriver {
  constructor() {
    this.rows = new Map();
    this.indexes = new Map();
    this.collections = {
      teamCounters: {
        createIndex: async (index, options) => { this.indexes.set('teamCounters', { index, options }); return 'key_1'; },
        async findOneAndUpdate(_filter, _pipeline, _options) {
          const seq = (thisDriver.rows.get('teamCounters:team')?.value?.seq || 0) + 1;
          const row = { key: 'team', value: { _id: 'team', seq } };
          thisDriver.rows.set('teamCounters:team', row);
          return { value: row };
        },
      },
    };
    const thisDriver = this;
  }

  db = {
    collection: name => {
      if (!this.collections[name]) {
        this.collections[name] = {
          createIndex: async (index, options) => { this.indexes.set(name, { index, options }); return 'key_1'; },
          find: () => ({ toArray: async () => [...this.rows.values()].filter(row => row.table === name).map(({ key, value }) => ({ key, value })) }),
          findOne: async filter => this.rows.get(`${name}:${filter.key}`) || null,
          findOneAndUpdate: async (filter, update) => {
            const row = this.rows.get(`${name}:${filter.key}`);
            if (!row || (filter['value.xp']?.$gte != null && row.value.xp < filter['value.xp'].$gte)) return null;
            if (update.$inc?.['value.xp']) row.value.xp += update.$inc['value.xp'];
            return { value: row };
          },
          deleteOne: async filter => {
            const key = `${name}:${filter.key}`;
            const row = this.rows.get(key);
            if (!row || (filter.value && JSON.stringify(row.value) !== JSON.stringify(filter.value))) return { deletedCount: 0 };
            this.rows.delete(key);
            return { deletedCount: 1 };
          },
        };
      }
      return this.collections[name];
    },
  };
}

function mongoClient() {
  const driver = new MongoDBDriver();
  const db = {
    driver,
    options: { nested: '..', nestedIsEnabled: true, cache: { isEnabled: true, capacity: 32 } },
    async table(name) {
      const collection = driver.db.collection(name);
      await collection.createIndex({ key: 1 }, { unique: true });
      return {
        cacheService: { delete() {} },
        async get(key) { return (await collection.findOne({ key }))?.value; },
        async set(key, value) {
          const row = { key, value: structuredClone(value), table: name };
          driver.rows.set(`${name}:${key}`, row);
          return true;
        },
        async delete(key) { return (await collection.deleteOne({ key })).deletedCount > 0; },
        async all(type = 'object') {
          const rows = [...driver.rows].filter(([rowKey]) => rowKey.startsWith(`${name}:`)).map(([rowKey, row]) => ({ key: rowKey.slice(name.length + 1), value: row.value }));
          return type === 'array' ? rows : Object.fromEntries(rows.map(row => [row.key, row.value]));
        },
        async has(key) { return Boolean(await collection.findOne({ key })); },
      };
    },
  };
  return {
    db,
    config: {},
    logger: { warn() {}, error() {} },
    table(name) { return db.table(name); },
  };
}

describe('GoodDB async table resolution', () => {
  it('awaits MongoDB table creation once, caches it, and preserves unique key indexing', async () => {
    const client = mongoClient();
    const first = await getTable(client, 'houses');
    const second = await getTable(client, 'houses');
    expect(first).toBe(second);
    expect(client.db.driver.indexes.get('houses')).toEqual({ index: { key: 1 }, options: { unique: true } });
    await first.set('owner-1', { district: 'North' });
    expect(await first.get('owner-1')).toEqual({ district: 'North' });
    expect(await first.has('owner-1')).toBe(true);
    expect(await first.all('array')).toEqual([{ key: 'owner-1', value: { district: 'North' } }]);
    expect(await first.delete('owner-1')).toBe(true);
    expect(await first.get('owner-1')).toBeUndefined();
  });

  it('recovers the GoodDB 2.5.0 existing-collection createTable error without changing storage semantics', async () => {
    const stored = new Map([['owner-1', { ownerId: 'owner-1', district: 'North' }]]);
    const driver = new RealMongoDBDriver({ uri: 'mongodb://127.0.0.1:27017' });
    driver.db = {
      async createCollection(name) { throw Object.assign(new Error(`Collection ${name} already exists`), { code: 48 }); },
      collection() {
        return {
          async createIndex() { return 'key_1'; },
          async findOne({ key }) { return stored.has(key) ? { key, value: stored.get(key) } : null; },
          async updateOne({ key }, update) { stored.set(key, update.$set.value); return { acknowledged: true }; },
        };
      },
    };
    const client = { db: new GoodDB(driver, { table: 'ForgecordDB', nested: '..', nestedIsEnabled: true, cache: { isEnabled: false } }) };
    const table = await getTable(client, 'houses');
    expect(await table.get('owner-1')).toEqual({ ownerId: 'owner-1', district: 'North' });
    await expect(table.set('owner-1', { ownerId: 'owner-1', district: 'West' })).resolves.toBe(true);
    expect(stored.get('owner-1').district).toBe('West');
  });

  it('supports MongoDB team create, retrieval, list, XP update, deletion, and non-reused numbering', async () => {
    const client = mongoClient();
    const first = await createTeam(client, { name: 'Mongo Alpha', leaderId: '111111111111111111', createdBy: '222222222222222222' });
    expect(first.number).toBe(1);
    expect(await getTeam(client, 1)).toMatchObject({ name: 'Mongo Alpha', leaderId: '111111111111111111' });
    expect((await listTeams(client)).map(team => team.number)).toEqual([1]);
    expect((await changeXp(client, 1, 12, 'add')).xp).toBe(12);
    await deleteTeam(client, 1);
    expect(await getTeam(client, 1)).toBeNull();
    const next = await createTeam(client, { name: 'Mongo Beta', leaderId: '333333333333333333', createdBy: '222222222222222222' });
    expect(next.number).toBe(2);
  });

  it('edits existing public messages, replaces missing messages, and cleans up on deletion', async () => {
    const client = mongoClient();
    const messages = new Map();
    let nextMessage = 0;
    const channel = {
      id: '444444444444444444', guildId: '555555555555555555',
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => true }),
      messages: { async fetch(id) { return messages.get(id) || null; } },
      send: vi.fn(async payload => {
        const message = {
          id: `message-${++nextMessage}`,
          author: { id: client.user.id },
          edit: vi.fn(async next => { message.payload = next; return message; }),
          delete: vi.fn(async () => { messages.delete(message.id); }),
        };
        message.payload = payload;
        messages.set(message.id, message);
        return message;
      }),
    };
    client.user = { id: '666666666666666666' };
    client.config.TEAM_INFO_CHANNEL_ID = channel.id;
    client.channels = { fetch: async () => channel };
    const team = await createTeam(client, { name: 'Public Team', leaderId: '111111111111111111', createdBy: '222222222222222222', guildId: channel.guildId });
    const originalRef = (await getTeam(client, team.number)).messageRef;
    expect(channel.send).toHaveBeenCalledOnce();

    await changeXp(client, team.number, 5, 'add');
    expect(channel.send).toHaveBeenCalledOnce();
    expect(messages.get(originalRef.messageId).edit).toHaveBeenCalledOnce();

    messages.delete(originalRef.messageId);
    await syncTeamMessage(client, team.number);
    const replacementRef = (await getTeam(client, team.number)).messageRef;
    expect(replacementRef.messageId).not.toBe(originalRef.messageId);
    expect(channel.send).toHaveBeenCalledTimes(2);

    await deleteTeam(client, team.number);
    expect(messages.has(replacementRef.messageId)).toBe(false);
  });
});
