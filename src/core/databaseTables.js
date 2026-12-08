'use strict';

const { GoodDB } = require('good.db');

const tablePromises = new WeakMap();

function isMongoDriver(driver) {
  return driver?.constructor?.name === 'MongoDBDriver';
}

function isExistingMongoCollection(error) {
  return error?.code === 48 || /NamespaceExists|already exists|collection exists/i.test(String(error?.message || error));
}

/**
 * Resolve a GoodDB table for both sync drivers and Mongo/MySQL async drivers.
 * GoodDB 2.5.0 returns a Promise from table() when the driver is asynchronous.
 */
async function getTable(client, name) {
  const db = client?.db;
  if (!db || typeof db.table !== 'function') throw new Error('Database has not been initialized.');

  let tables = tablePromises.get(db);
  if (!tables) tablePromises.set(db, (tables = new Map()));
  if (tables.has(name)) return tables.get(name);

  const promise = Promise.resolve().then(() => db.table(name)).catch(error => {
    const driver = db.driver;
    if (isMongoDriver(driver) && isExistingMongoCollection(error)) {
      return new GoodDB(driver, { ...db.options, table: name });
    }
    throw error;
  }).then(async table => {
    if (!table || typeof table.get !== 'function' || typeof table.set !== 'function' || typeof table.all !== 'function') {
      throw new TypeError(`GoodDB returned an invalid table for "${name}".`);
    }
    // GoodDB stores each logical key as a Mongo document. This index preserves
    // its key/value semantics when more than one process writes concurrently.
    if (isMongoDriver(db.driver)) {
      const collection = db.driver.db?.collection?.(name);
      if (!collection) throw new Error(`MongoDB collection "${name}" is unavailable.`);
      await collection.createIndex({ key: 1 }, { unique: true });
    }
    return table;
  });

  tables.set(name, promise);
  try {
    return await promise;
  } catch (error) {
    if (tables.get(name) === promise) tables.delete(name);
    throw error;
  }
}

function invalidateTableCache(client, table, key) {
  table?.cacheService?.delete(String(key));
}

module.exports = { getTable, invalidateTableCache, isMongoDriver };
