const mongoose = require("mongoose");

const label = { type: String, trim: true, maxlength: 100, match: /^[^\r\n\t\u2028\u2029]*$/ };

module.exports = new mongoose.Schema({
  pageCount: { type: Number, min: 1, validate: Number.isSafeInteger },
  size: label,
  paperFinish: label,
  cover: label,
  binding: label,
  presentationBox: label,
}, { _id: false });
