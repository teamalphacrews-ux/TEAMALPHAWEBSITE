const { Schema } = require('mongoose');
const event = new Schema({
  key: String, title: String, date: String, start: String, end: String,
  startAt: Date, endAt: Date, overnight: Boolean, venue: String, shots: String,
}, { _id:false });

// Only the dedicated planner routes select this private subdocument.
module.exports = new Schema({
  revision: Number, binding: String, shareHash: String, zone: String,
  state: { type:String, enum:['Planning', 'Pending', 'Changes requested', 'Approved'] },
  proposal: [event], confirmed: [event], note: String,
  submittedAt: Date, approvedAt: Date, approvedRevision: Number,
}, { _id:false });
