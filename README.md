# cybermysql

A server-side SQL resource for [CyberMP](https://cyber.mp), inspired by the portable API of [oxmysql](https://github.com/overextended/oxmysql). `cybermysql` provides a shared MySQL/MariaDB connection pool and server exports that JavaScript and Lua resources can use.

> **Status:** SQL queries, transactions, JavaScript/Lua exports, and provider restarts have been verified on a CyberMP server.

## Features

- One shared `mysql2` pool for server resources.
- Parameterized queries, positional and named placeholders, prepared statements, and transactions.
- Promise- and callback-based JavaScript API.
- CyberMP server exports and a Lua facade with callbacks and coroutine `.await` methods.
- Progressive connection retries, a bounded queue, clean shutdown, and slow-query warnings.
- Validated JSON or MySQL/MariaDB URL configuration, including TLS support.

## Requirements

- A CyberMP server with the JavaScript and Lua runtimes enabled.
- Node.js 22 or later to build the resource.
- Bun to run the repository's tests.
- A MySQL or MariaDB server reachable from the game server.

## Installation

From the repository root, build the resource:

```sh
npm install
npm run build
```

Copy these files into your server's `resources/cybermysql/` directory:

```text
resource.toml
config.example.json
dist/server.js
lib/MySQL.lua
```

Create `resources/cybermysql/config.json` from `config.example.json` and enter your database connection details. **Never commit `config.json` or publish database credentials.** Git ignores this file.

Add the provider before any resource that calls its exports in `server.toml`:

```toml
resources = [
  "hotreload",
  "cybermysql",
  "my_gamemode"
]
```

CyberMP starts resources in the order listed. SQL exports are server-side only and cannot be called directly from client scripts.

## Configuration

You can configure the connection with separate fields:

```json
{
  "host": "127.0.0.1",
  "port": 3306,
  "user": "game",
  "password": "change-me",
  "database": "game",
  "connectionLimit": 10,
  "queueLimit": 1000,
  "connectTimeout": 10000,
  "multipleStatements": false,
  "slowQueryWarningMs": 200,
  "ssl": false
}
```

Or provide a URL through `connectionString`:

```json
{
  "connectionString": "mysql://game:password@127.0.0.1:3306/game?connectionLimit=10&ssl=true"
}
```

Special characters in URL credentials must be percent-encoded. Separate fields supplied alongside `connectionString` override the URL values. Unknown or invalid options cause startup to fail.

`multipleStatements` is disabled by default. Bind user-supplied values with `?` or `:name` placeholders; never build SQL by concatenating untrusted input. For TLS, `ssl` accepts `true` or an object with `ca`, `cert`, `key`, `rejectUnauthorized`, and `minVersion`. Certificate validation is enabled by default.

## JavaScript

### Call the exports directly

In a server resource that starts after `cybermysql`:

```js
const db = exports.cybermysql;

const player = await db.single(
  'SELECT id, name FROM players WHERE id = ?',
  [playerId]
);

const balance = await db.scalar(
  'SELECT balance FROM accounts WHERE player_id = :playerId',
  { playerId }
);
```

Promises reject when a query fails. Exports also accept a callback as their last argument; it receives `(result, error)`.

### Use the `MySQL` library

The JavaScript consumer wrapper is in `lib/MySQL.js`, with TypeScript declarations in `lib/MySQL.d.ts`:

```js
import MySQL from './lib/MySQL.js';

const rows = await MySQL.query(
  'SELECT id, name FROM players WHERE active = ?',
  [true]
);
```

Copy the wrapper into the consuming resource. It calls the `cybermysql` provider through CyberMP's export registry.

## Lua

Each resource has its own Lua state. To create the `MySQL` global in a consuming resource, load the provided facade from its `server.lua`:

```lua
local source = mp.resources.loadFile('cybermysql', 'lib/MySQL.lua')
assert(source, 'cybermysql/lib/MySQL.lua could not be found')

local wrapper, loadError = load(source, '@cybermysql/lib/MySQL.lua')
assert(wrapper, loadError)
wrapper()
```

Call `.await` methods inside a CyberMP coroutine, such as a spawned task:

```lua
mp.spawnTask(function()
  local player = MySQL.single.await(
    'SELECT id, name FROM players WHERE id = ?',
    { playerId }
  )

  if player then
    print(('Player: %s'):format(player.name))
  end
end)
```

The facade also supports callbacks:

```lua
MySQL.query(
  'SELECT id, name FROM players WHERE active = ?',
  { true },
  function(rows, err)
    if err then
      print('[cybermysql] ' .. tostring(err))
      return
    end

    print(('Active players: %d'):format(#rows))
  end
)
```

The callback receives the result and `nil` on success, or a nil result and an error on failure. You can also call the Lua export directly without loading the facade: `mp.exports.cybermysql:query(sql, parameters, callback)`.

## API

| Method | Result |
| --- | --- |
| `query` | Rows for result sets, or the mysql2 result for other statements |
| `single` | First row, or `null` in JavaScript |
| `scalar` | First column of the first row, or `null` |
| `insert` | Inserted ID (`insertId`) |
| `update` | Number of affected rows (`affectedRows`) |
| `prepare` | Prepared execution with a result adapted to the statement type |
| `rawExecute` | Raw result from `connection.execute` |
| `transaction` | Commits the full statement list, or rolls back and rejects |
| `startTransaction` | JavaScript callback transaction with a 30-second timeout |
| `store` | Stores a query and returns a reusable reference |
| `isReady`, `awaitConnection`, `ready` | Check or wait for connection readiness |

Aliases include `fetch` and `fetchAll` for `query`, `fetchSingle` for `single`, and `fetchScalar` for `scalar`. In the Lua facade, `MySQL.Async` uses callbacks and `MySQL.Sync` uses coroutine `.await` methods; `execute` maps to `update` in these aliases.

Positional (`?`) and named (`:name`) values are bound by mysql2. Missing positional values are padded with `NULL`; extra values are rejected. `prepare` and `rawExecute` also accept a list of parameter sets, which are executed sequentially.

```js
await db.transaction([
  {
    query: 'UPDATE accounts SET balance = balance - ? WHERE id = ?',
    values: [100, sourceId]
  },
  {
    query: 'UPDATE accounts SET balance = balance + ? WHERE id = ?',
    values: [100, targetId]
  }
]);
```

JavaScript store references start at `0`; the Lua facade exposes IDs starting at `1`.

## Connections and errors

The pool and its queue are bounded by `connectionLimit` and `queueLimit`. The connection monitor retries with progressive backoff after a failure. `cybermysql` closes the pool when the resource stops; restarting the provider registers the exports again and creates a new pool.

Failed queries are never retried automatically. If the connection drops during a write, determine whether the operation was applied before retrying it. Slow-query warnings do not include SQL parameter values.

## Examples

- [`examples/consumer-resource`](examples/consumer-resource): JavaScript consumer.
- [`examples/lua-consumer`](examples/lua-consumer): Lua consumer and `MySQL` facade.

## Development and verification

```sh
npm install
npm run build
npm run typecheck
npm test
```

Unit tests require Bun. Integration tests use a MySQL/MariaDB database configured with environment variables:

```text
CYBERMYSQL_TEST_HOST
CYBERMYSQL_TEST_USER
CYBERMYSQL_TEST_DATABASE
CYBERMYSQL_TEST_PORT       (optional, defaults to 3306)
CYBERMYSQL_TEST_PASSWORD   (optional)
```

The integration tests create and drop a temporary table. Use a test schema with permission to create and drop tables, then run `npm run test:integration`.

## Contributing

Contributions are welcome. Feel free to open an issue or pull request to report bugs, improve the documentation, add tests, or suggest new features. For larger changes, open an issue first so the approach can be discussed. Keep pull requests focused and include tests for behavior changes.

## License

This project is licensed under LGPL-3.0-or-later. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md) for the license and attribution details.
