local wrapperSource = mp.resources.loadFile('cybermysql', 'lib/MySQL.lua')
assert(wrapperSource, 'cybermysql/lib/MySQL.lua could not be loaded')

local wrapper, loadError = load(wrapperSource, '@cybermysql/lib/MySQL.lua')
assert(wrapper, loadError)
wrapper()

local function checkDatabase(context)
  mp.spawnTask(function()
    local ok, version = pcall(function()
      return MySQL.scalar.await('SELECT VERSION()')
    end)
    if not ok then
      print('[cybermysql-lua-example] ' .. context .. ' failed: ' .. tostring(version))
      return
    end

    print('[cybermysql-lua-example] ' .. context .. ': MySQL ' .. tostring(version))

    MySQL.query('SELECT 1 AS ok', function(rows, err)
      if err then
        print('[cybermysql-lua-example] query failed: ' .. tostring(err))
        return
      end
      print('[cybermysql-lua-example] query result: ' .. tostring(rows[1].ok))
    end)
  end)
end

mp.events.add('anyServerResourceStart', function(resourceName)
  if resourceName == 'cybermysql' then
    checkDatabase('provider started')
  end
end)

checkDatabase('initial query')
