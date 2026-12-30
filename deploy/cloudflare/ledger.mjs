// A single named SQLite Durable Object owns every admission decision.
// Keep rolling one-minute events for rate limiting, even after lease release.
// An orphaned lease outlives the 125s request deadline, then expires by itself.
export class Ledger {
  constructor(storage) {
    this.store=storage;
    this.sql=storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS daily(day INTEGER, subject TEXT, n INTEGER NOT NULL, PRIMARY KEY(day,subject))");
    this.sql.exec("CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY, kind TEXT, uid TEXT, at INTEGER, until_ms INTEGER)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS recent ON events(kind,uid,at)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS active ON events(kind,until_ms)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS expired ON events(at)");
  }

  admit(kind, uid, model, caps, now=Date.now()) {
    return this.store.transactionSync(()=>{
      const sql=this.sql;
      const day=Math.floor((now+28800000)/86400000);
      const user=uid+"|"+model;
      const count=(query,...args)=>sql.exec(query,...args).one().n;
      if (!Object.hasOwn(caps.dailyLimits,model) ||
          count("SELECT coalesce(max(n),0) n FROM daily WHERE day=? AND subject=?",day,user)>=caps.dailyLimits[model]) return null;
      if (count("SELECT count(*) n FROM events WHERE kind=? AND until_ms>?",kind,now)>=caps.globalConcurrent ||
          count("SELECT count(*) n FROM events WHERE kind=? AND uid=? AND until_ms>?",kind,uid,now)>=caps.concurrent ||
          count("SELECT count(*) n FROM events WHERE kind=? AND uid=? AND at>?",kind,uid,now-60000)>=caps.rpm) return null;
      sql.exec("DELETE FROM events WHERE at<=?",now-150000);
      sql.exec("DELETE FROM daily WHERE day<?",day);
      const id=crypto.randomUUID();
      sql.exec("INSERT INTO events VALUES(?,?,?,?,?)",id,kind,uid,now,now+150000);
      if (kind==="call") {
        sql.exec("INSERT INTO daily VALUES(?,?,1) ON CONFLICT(day,subject) DO UPDATE SET n=n+1",day,user);
      }
      return id;
    });
  }

  release(id) {
    this.sql.exec("UPDATE events SET until_ms=0 WHERE id=?",id);
  }
}
