import { describe, expect, test } from 'bun:test';
import { readConfig } from '../../src/cybermysql/config';

describe('cybermysql configuration', () => {
  test('applies defaults and preserves configured credentials', () => {
    expect(readConfig('{"host":"db.internal","user":"game","password":"secret","database":"game"}'))
      .toMatchObject({ host: 'db.internal', port: 3306, user: 'game', password: 'secret', database: 'game', connectionLimit: 10, queueLimit: 1000 });
  });

  test('parses encoded mysql URLs and explicit fields override URL values', () => {
    const config = readConfig(JSON.stringify({
      connectionString: 'mysql://my%40user:p%3Ass@db.internal:3307/game?connectionLimit=8&multipleStatements=false',
      password: 'override',
    }));
    expect(config).toMatchObject({
      host: 'db.internal', port: 3307, user: 'my@user', password: 'override', database: 'game',
      connectionLimit: 8, multipleStatements: false,
    });
  });

  test('supports verified TLS options without accepting arbitrary driver options', () => {
    expect(readConfig(JSON.stringify({ ssl: { ca: 'certificate', rejectUnauthorized: true, minVersion: 'TLSv1.3' } })).ssl)
      .toEqual({ ca: 'certificate', rejectUnauthorized: true, minVersion: 'TLSv1.3' });
    expect(readConfig('{"connectionString":"mysql://game:secret@db.internal/game?ssl=true"}').ssl).toEqual({});
    expect(() => readConfig('{"ssl":{"rejectUnauthorized":false,"unknown":true}}')).toThrow("unsupported ssl option 'unknown'");
  });

  test('rejects invalid configuration and unsafe pool sizes', () => {
    expect(() => readConfig('{')).toThrow('Invalid config.json');
    expect(() => readConfig('{"connectionLimit":0}')).toThrow('connectionLimit must be an integer');
    expect(() => readConfig('[]')).toThrow('must contain a JSON object');
    expect(() => readConfig('{"unknownOption":true}')).toThrow("unsupported option 'unknownOption'");
    expect(() => readConfig('{"connectionString":"https://db.internal/game"}')).toThrow('protocol must be mysql:// or mariadb://');
  });
});
