using Microsoft.Data.Sqlite;

namespace Verti.Services;

internal static class SqliteSchema
{
    /// <summary>Adds a column to an existing table if it isn't there yet (SQLite has no ADD COLUMN IF NOT EXISTS).</summary>
    public static bool AddColumn(SqliteConnection db, string table, string column, string definition)
    {
        using var check = db.CreateCommand();
        check.CommandText = $"SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name = '{column}'";
        if ((long)check.ExecuteScalar()! > 0) return false;
        using var add = db.CreateCommand();
        add.CommandText = $"ALTER TABLE {table} ADD COLUMN {column} {definition}";
        add.ExecuteNonQuery();
        return true;
    }

    /// <summary>The sync columns shared by events and to-dos.</summary>
    public static void AddSyncColumns(SqliteConnection db, string table)
    {
        AddColumn(db, table, "google_id", "TEXT");                   // the item's id at Google, once pushed or pulled
        AddColumn(db, table, "account", "TEXT");                     // the Google account email it syncs with; null = not yet
        // Local edits not yet pushed (a counter, see MarkPushed). Items from before sync existed all count as new.
        if (AddColumn(db, table, "dirty", "INTEGER NOT NULL DEFAULT 0"))
        {
            using var mark = db.CreateCommand();
            mark.CommandText = $"UPDATE {table} SET dirty = 1";
            mark.ExecuteNonQuery();
        }
        AddColumn(db, table, "deleted", "INTEGER NOT NULL DEFAULT 0"); // deleted here; kept until Google has the delete
        using var index = db.CreateCommand(); // each pulled item is looked up by its Google id
        index.CommandText = $"CREATE INDEX IF NOT EXISTS {table}_google ON {table}(google_id)";
        index.ExecuteNonQuery();
    }
}
