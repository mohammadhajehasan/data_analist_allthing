import Database from 'better-sqlite3';

const db = new Database('data/dev-verify.db', { readonly: true });
const schema = db.prepare("select sql from sqlite_master where name = 'datasets'").get();
console.log(schema?.sql);
const row = db
  .prepare("select id, user_id, name, row_count, column_count, length(data) as dataLen, length(columns) as colsLen from datasets where id = 'ds-water-250k'")
  .get();
console.log(row);
