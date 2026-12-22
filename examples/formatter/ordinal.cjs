function calendarOrdinal(year, month, day) {
    var current = new Date(0).setUTCFullYear(year, month, day);
    var start = new Date(0).setUTCFullYear(year, 0, 1);
    return (current - start) / 86400000 + 1;
}
module.exports = calendarOrdinal;
