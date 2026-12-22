const mongoose = require('mongoose');
const { Schema, models, model } = mongoose;
const ref = Schema.Types.ObjectId;

// Tenant models only. Internal conversations are never client support threads.
const channel = new Schema({
  _id: String,
  name: String,
  normalized: String,
  assignees: [ref],
  createdBy: ref,
  memberIds: { type: [ref], default: undefined },
  memberVersion: Number,
  latest: ref,
  lastAuthor: ref,
}, { timestamps: true });
channel.index({ normalized: 1 }, { unique: true, sparse: true });

const post = new Schema({
  room: { type: String, required: true },
  authorId: { type: ref, required: true },
  nonce: { type: String, required: true },
  text: { type: String, maxlength: 4000, required() { return !this.attachment; } },
  attachment: new Schema({
    name: { type: String, required: true },
    mime: { type: String, required: true },
    size: { type: Number, required: true },
    kind: { type: String, enum: ['image', 'video', 'audio', 'file', 'voice'], required: true },
  }, { _id: false }),
  attachmentBytes: { type: Buffer, select: false },
  forwarded: { type: Boolean, default: false },
  teammateId: ref,
  stars: [ref],
  hiddenFor: [ref],
  poll: new Schema({
    options: [{ type: String, maxlength: 100, required: true }],
    multiple: Boolean,
    closed: { type: Boolean, default: false },
    votes: [new Schema({ by: ref, choice: Number }, { _id: false })],
  }, { _id: false }),
  replyTo: ref,
  kind: { type: String, enum: ['message', 'meeting', 'assignment', 'poll', 'sticker', 'contact', 'task'], default: 'message' },
  task: new Schema({
    taskId: { type: ref, required: true },
    assigneeId: { type: ref, required: true },
    dueDate: String,
  }, { _id: false }),
  meeting: new Schema({ start: Date, minutes: Number, url: String, cancelled: Boolean }, { _id: false }),
  pinned: { type: Boolean, default: false },
  reactions: { type: [new Schema({ by: ref, emoji: String }, { _id: false })], default: [] },
  editedAt: Date,
}, { timestamps: true });
post.index({ room: 1, _id: -1 });
post.index({ room: 1, authorId: 1, nonce: 1 }, { unique: true });
const read = new Schema({
  _id: String, latest: ref, clearedThrough: ref,
  favorite: Boolean, muted: Boolean, archived: Boolean,
});

module.exports = {
  Channel: models.TeamChannel || model('TeamChannel', channel),
  Post: models.TeamPost || model('TeamPost', post),
  Read: models.TeamRead || model('TeamRead', read),
};
