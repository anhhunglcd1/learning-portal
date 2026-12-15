module.exports = async function transact(pool, work) {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const value = await work(connection);
        await connection.commit();
        return value;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};
