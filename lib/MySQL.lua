local provider = mp.exports.cybermysql
if not provider then
  error('cybermysql must be started before this resource.', 0)
end

local storedQueries = {}
local MySQL = rawget(_G, 'MySQL') or {}

local function resolveQuery(query, transaction)
  if type(query) == 'number' then
    local providerId = storedQueries[query]
    if providerId == nil then
      error('First argument received invalid query store reference.', 3)
    end
    return providerId
  end

  if transaction then
    if type(query) ~= 'table' then
      error('First argument expected a transaction table.', 3)
    end
    return query
  end

  if type(query) ~= 'string' or query == '' then
    error('First argument expected a non-empty SQL string or stored query id.', 3)
  end
  return query
end

local function safeArguments(query, parameters, callback, transaction)
  query = resolveQuery(query, transaction)
  if type(parameters) == 'function' and callback == nil then
    callback = parameters
    parameters = nil
  end
  if parameters ~= nil and type(parameters) ~= 'table' then
    error('SQL parameters must be a Lua table or callback.', 3)
  end
  if callback ~= nil and type(callback) ~= 'function' then
    error('SQL callback must be a function.', 3)
  end
  return query, parameters, callback
end

local function waitForResult(start)
  local thread, isMain = coroutine.running()
  if not thread or isMain then
    error('MySQL.await must run inside an mp task or event coroutine.', 3)
  end

  local completed = false
  local result
  local failure
  start(function(value, err)
    result = value
    failure = err
    completed = true
  end)

  while not completed do
    mp.wait(0)
  end

  if failure then error(tostring(failure), 3) end
  return result
end

local function makeMethod(name, isTransaction)
  local method = {}

  method.await = function(query, parameters)
    query, parameters = safeArguments(query, parameters, nil, isTransaction)
    return waitForResult(function(callback)
      provider[name](provider, query, parameters, callback)
    end)
  end

  return setmetatable(method, {
    __call = function(_, query, parameters, callback)
      query, parameters, callback = safeArguments(query, parameters, callback, isTransaction)
      if callback then
        provider[name](provider, query, parameters, callback)
        return nil
      end
      return method.await(query, parameters)
    end,
  })
end

for _, name in ipairs({
  'query', 'single', 'scalar', 'insert', 'update', 'prepare', 'rawExecute', 'transaction',
}) do
  MySQL[name] = makeMethod(name, name == 'transaction')
end

MySQL.execute = MySQL.query
MySQL.fetch = MySQL.query
MySQL.fetchAll = MySQL.query
MySQL.fetchSingle = MySQL.single
MySQL.fetchScalar = MySQL.scalar

local function store(query, callback)
  if type(query) ~= 'string' or query == '' then
    error('MySQL.store expects a non-empty SQL string.', 2)
  end
  local providerId = provider:store(query)
  local id = #storedQueries + 1
  storedQueries[id] = providerId
  if callback then callback(id) end
  return id
end

MySQL.store = store
MySQL.isReady = function()
  return provider:isReady()
end
MySQL.awaitConnection = function()
  return waitForResult(function(callback)
    provider:awaitConnection(callback)
  end)
end

local ready = {}
ready.await = MySQL.awaitConnection
setmetatable(ready, {
  __call = function(_, callback)
    if callback ~= nil and type(callback) ~= 'function' then
      error('MySQL.ready expects a callback.', 2)
    end
    if callback then
      provider:awaitConnection(function(_, err)
        if err then error(tostring(err), 0) end
        callback()
      end)
      return nil
    end
    return MySQL.awaitConnection()
  end,
})
MySQL.ready = ready

MySQL.Async = {
  query = MySQL.query,
  fetchAll = MySQL.query,
  single = MySQL.single,
  fetchSingle = MySQL.single,
  scalar = MySQL.scalar,
  fetchScalar = MySQL.scalar,
  insert = MySQL.insert,
  update = MySQL.update,
  execute = MySQL.update,
  prepare = MySQL.prepare,
  rawExecute = MySQL.rawExecute,
  transaction = MySQL.transaction,
  store = store,
}

MySQL.Sync = {
  query = MySQL.query.await,
  fetchAll = MySQL.query.await,
  single = MySQL.single.await,
  fetchSingle = MySQL.single.await,
  scalar = MySQL.scalar.await,
  fetchScalar = MySQL.scalar.await,
  insert = MySQL.insert.await,
  update = MySQL.update.await,
  execute = MySQL.update.await,
  prepare = MySQL.prepare.await,
  rawExecute = MySQL.rawExecute.await,
  transaction = MySQL.transaction.await,
  store = store,
}

rawset(_G, 'MySQL', MySQL)
