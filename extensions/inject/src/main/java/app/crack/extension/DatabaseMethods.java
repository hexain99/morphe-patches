package app.crack.extension;

import android.util.Log;

import androidx.sqlite.SQLiteConnection;
import androidx.sqlite.SQLiteStatement;
import androidx.sqlite.driver.bundled.BundledSQLite;
import androidx.sqlite.driver.bundled.BundledSQLiteDriver;

import java.io.File;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.regex.Pattern;

/**
 * One SQLite database per plugin, at {@code files/crack-inject/<id>/data.db}, behind {@link Bridge}'s
 * methods:
 * <ul>
 *     <li>{@code dbQuery(id, sql, args, transaction)}: what a query returns, as
 *     {@code { columns, rows }}, each row an array of values in the order of the columns.</li>
 *     <li>{@code dbExecute(id, statements, transaction)}: runs {@code { sql, args }} statements in one
 *     transaction, all or none, and answers how many rows they changed. Given a transaction, they
 *     are part of it.</li>
 *     <li>{@code dbBegin(id)}, which answers the transaction's number, and
 *     {@code dbCommit(id, transaction)}, {@code dbRollback(id, transaction)}: a transaction
 *     that spans calls, each of which passes its number. Outside one, the number is 0.</li>
 * </ul>
 * Transactions are this class's alone: a statement that begins, ends, or marks one (BEGIN, COMMIT,
 * SAVEPOINT, and so on) is refused, so no plugin can commit part of a transaction.
 * The databases run on AndroidX Bundled SQLite, a SQLite of its own that the Palace patch adds to the
 * APK, so plugins get the same, recent SQLite on every Android version. Crack's own databases stay
 * on Android's SQLite; no file is opened by both.
 * <p>
 * Arguments bind as SQLite values: a whole number as an integer, another number as a real, a boolean
 * as 1 or 0, a {@code byte[]} as a blob. Numbers come back as doubles and blobs as {@code byte[]}.
 * <p>
 * A connection is used by one thread at a time, so each database has one thread of its own that runs
 * all its work, and a transaction stays on it across calls. A call that fails inside an open
 * transaction dooms it: the calls after it fail, and commit rolls it back and fails, so the plugin
 * never commits half of what it meant to. Palace makes the plugin's other calls wait while its
 * transaction is open.
 */
final class DatabaseMethods {
    private static final String TAG = "CrackInject";
    private static final Pattern ID = Pattern.compile("[a-z0-9][a-z0-9-]{0,63}");
    /** The first keyword of a statement that controls transactions, after any spaces and comments. */
    private static final Pattern TRANSACTION_CONTROL = Pattern.compile("(?:\\s|--[^\\n]*|/\\*.*?(?:\\*/|$))*(?:BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\\b", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Map<String, Database> open = new HashMap<>();
    private static BundledSQLiteDriver driver;

    // Column types, as SQLite's C API numbers them.
    private static final int SQLITE_INTEGER = 1;
    private static final int SQLITE_FLOAT = 2;
    private static final int SQLITE_BLOB = 4;
    private static final int SQLITE_NULL = 5;

    /** A plugin's database and the one thread that uses it. Its fields are touched on that thread only. */
    private static final class Database {
        final String id;
        final ExecutorService thread;
        SQLiteConnection connection;
        /** The open transaction's number, or 0 when none is open. */
        long transaction;
        /** The number of the last transaction begun. */
        long lastTransaction;
        /** Whether a call failed in the open transaction, which can then only roll back. */
        boolean failed;

        Database(String id) {
            this.id = id;
            thread = Executors.newSingleThreadExecutor(runnable -> {
                Thread each = new Thread(runnable, "PalaceDb-" + id);
                each.setDaemon(true);
                return each;
            });
        }
    }

    private interface Work {
        Object run(Database database) throws Exception;
    }

    private DatabaseMethods() {
    }

    /** Answers the column names, a {@code String[]}, then the rows, an {@code Object[][]}. */
    static Object[] query(String id, String sql, Object[] args, long transaction) throws Exception {
        return (Object[]) on(id, d -> part(d, transaction, () -> query(d.connection, sql, args)));
    }

    /** Runs each statement of {@code sql} with the arguments at its index in {@code args}. */
    static double execute(String id, String[] sql, Object[][] args, long transaction) throws Exception {
        return (double) on(id, d -> part(d, transaction, () -> transaction == 0 ? execute(d.connection, sql, args) : run(d.connection, sql, args)));
    }

    static double begin(String id) throws Exception {
        return (double) on(id, DatabaseMethods::begin);
    }

    static void commit(String id, long transaction) throws Exception {
        on(id, d -> commit(d, transaction));
    }

    static void rollback(String id, long transaction) throws Exception {
        on(id, d -> rollback(d, transaction));
    }

    private static synchronized Database database(String id) {
        if (!ID.matcher(id).matches()) throw new IllegalArgumentException("Bad plugin ID: " + id);
        Database database = open.get(id);
        if (database == null) {
            database = new Database(id);
            open.put(id, database);
        }
        return database;
    }

    private static synchronized BundledSQLiteDriver driver() {
        // Loads libsqliteJni.so, which the Palace patch adds to the APK's lib/<abi>/.
        if (driver == null) driver = new BundledSQLiteDriver();
        return driver;
    }

    /** Runs the work on the database's thread, opening the database there the first time. */
    private static Object on(String id, Work work) throws Exception {
        Database database = database(id);
        Future<Object> result = database.thread.submit(() -> {
            if (database.connection == null) {
                File file = new File(ScriptLoader.context().getFilesDir(), "crack-inject/" + database.id + "/data.db");
                //noinspection ResultOfMethodCallIgnored
                file.getParentFile().mkdirs();
                database.connection = driver().open(file.getPath(), BundledSQLite.SQLITE_OPEN_READWRITE | BundledSQLite.SQLITE_OPEN_CREATE);
            }
            return work.run(database);
        });
        try {
            return result.get();
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            throw cause instanceof Exception ? (Exception) cause : e;
        }
    }

    private static void exec(SQLiteConnection connection, String sql) {
        try (SQLiteStatement statement = connection.prepare(sql)) {
            statement.step();
        }
    }

    /** Ends the open transaction without keeping it. SQLite may already have rolled it back, as after a full disk. */
    private static void endWithoutCommit(Database database) {
        database.transaction = 0;
        database.failed = false;
        if (database.connection.inTransaction()) exec(database.connection, "ROLLBACK");
    }

    /**
     * Runs a call that is part of {@code transaction}, or of none when it is 0. A call that fails in a
     * transaction dooms it.
     */
    private static Object part(Database database, long transaction, Callable<Object> work) throws Exception {
        if (transaction == 0) {
            // Palace holds a plugin's other calls while its transaction is open, so one still open
            // here was left by a JavaScript runtime that is gone, such as before a reload.
            abandon(database);
            return work.call();
        }
        if (transaction != database.transaction) throw new IllegalStateException("The transaction has ended");
        // SQLite ends a transaction itself on some errors, such as INSERT OR ROLLBACK or a full disk,
        // and a later call would then run and be kept on its own.
        if (database.failed || !database.connection.inTransaction()) {
            database.failed = true;
            throw new IllegalStateException("A call in the transaction failed, so it can only roll back");
        }
        try {
            return work.call();
        } catch (Exception e) {
            database.failed = true;
            throw e;
        }
    }

    /** Rolls back a transaction left open by a JavaScript runtime that is gone. */
    private static void abandon(Database database) {
        if (database.transaction == 0) return;
        Log.w(TAG, "Rolling back a transaction left open in " + database.id);
        endWithoutCommit(database);
    }

    private static Object begin(Database database) {
        abandon(database);
        exec(database.connection, "BEGIN IMMEDIATE");
        database.transaction = ++database.lastTransaction;
        database.failed = false;
        return (double) database.transaction;
    }

    private static Object commit(Database database, long transaction) {
        if (transaction == 0 || transaction != database.transaction) throw new IllegalStateException("The transaction has ended");
        if (database.failed) {
            endWithoutCommit(database);
            throw new IllegalStateException("The transaction was rolled back: a call in it failed");
        }
        try {
            exec(database.connection, "COMMIT");
        } finally {
            if (database.connection.inTransaction()) exec(database.connection, "ROLLBACK");
            database.transaction = 0;
        }
        return null;
    }

    private static Object rollback(Database database, long transaction) {
        // A transaction that has ended, such as one rolled back after a reload, has nothing to undo.
        if (transaction != 0 && transaction == database.transaction) endWithoutCommit(database);
        return null;
    }

    /** Compiles a statement of the plugin's, which may not control transactions. */
    private static SQLiteStatement prepare(SQLiteConnection connection, String sql) {
        if (TRANSACTION_CONTROL.matcher(sql).lookingAt()) throw new IllegalArgumentException("Use the database's transaction methods instead of " + sql.trim());
        return connection.prepare(sql);
    }

    private static Object[] query(SQLiteConnection connection, String sql, Object[] params) {
        String[] columns;
        List<Object[]> rows = new ArrayList<>();
        try (SQLiteStatement statement = prepare(connection, sql)) {
            bind(statement, params);
            columns = new String[statement.getColumnCount()];
            for (int i = 0; i < columns.length; i++) columns[i] = statement.getColumnName(i);
            while (statement.step()) {
                Object[] row = new Object[columns.length];
                for (int i = 0; i < columns.length; i++) row[i] = value(statement, i);
                rows.add(row);
            }
        }
        return new Object[]{columns, rows.toArray(new Object[0][])};
    }

    /** Runs the statements in a transaction of their own. */
    private static double execute(SQLiteConnection connection, String[] sql, Object[][] args) {
        exec(connection, "BEGIN IMMEDIATE");
        boolean committed = false;
        try {
            double changes = run(connection, sql, args);
            exec(connection, "COMMIT");
            committed = true;
            return changes;
        } finally {
            if (!committed && connection.inTransaction()) exec(connection, "ROLLBACK");
        }
    }

    private static double run(SQLiteConnection connection, String[] sql, Object[][] args) {
        long before = totalChanges(connection);
        for (int i = 0; i < sql.length; i++) {
            try (SQLiteStatement compiled = prepare(connection, sql[i])) {
                bind(compiled, args[i]);
                //noinspection StatementWithEmptyBody
                while (compiled.step()) {
                    // A statement that returns rows, such as a PRAGMA, runs to its end.
                }
            }
        }
        return totalChanges(connection) - before;
    }

    private static long totalChanges(SQLiteConnection connection) {
        try (SQLiteStatement statement = connection.prepare("SELECT total_changes()")) {
            statement.step();
            return statement.getLong(0);
        }
    }

    private static void bind(SQLiteStatement statement, Object[] params) {
        for (int i = 0; i < params.length; i++) {
            Object param = params[i];
            int index = i + 1;
            if (param == null) statement.bindNull(index);
            else if (param instanceof Boolean) statement.bindLong(index, (Boolean) param ? 1 : 0);
            else if (param instanceof Number) {
                double number = ((Number) param).doubleValue();
                if (number == Math.rint(number) && Math.abs(number) < 0x1p53) statement.bindLong(index, (long) number);
                else statement.bindDouble(index, number);
            } else if (param instanceof String) statement.bindText(index, (String) param);
            else if (param instanceof byte[]) statement.bindBlob(index, (byte[]) param);
            else throw new IllegalArgumentException("Cannot bind " + param.getClass().getSimpleName() + " to parameter " + index);
        }
    }

    private static Object value(SQLiteStatement statement, int column) {
        switch (statement.getColumnType(column)) {
            case SQLITE_NULL:
                return null;
            case SQLITE_INTEGER:
                // JavaScript's numbers are doubles.
                return (double) statement.getLong(column);
            case SQLITE_FLOAT:
                return statement.getDouble(column);
            case SQLITE_BLOB:
                return statement.getBlob(column);
            default:
                return statement.getText(column);
        }
    }
}
