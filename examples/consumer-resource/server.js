const MySQL = exports.cybermysql;

async function checkDatabase(context) {
  try {
    const version = await MySQL.scalar('SELECT VERSION()');
    console.log(`[db-consumer-example] ${context}: cybermysql returned ${version}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[db-consumer-example] ${context}: query failed: ${message}`);
  }
}

mp.events.on('anyServerResourceStart', (resourceName) => {
  if (resourceName === 'cybermysql') void checkDatabase('after provider restart');
});

void checkDatabase('initial query');
