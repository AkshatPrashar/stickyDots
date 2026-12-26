import mongoose from 'mongoose';
import {
  DEFAULT_BACKGROUND_COLOR,
  DEFAULT_NOTE_SIZE,
  createEmptyTipTapDoc,
  createEmptyDrawing,
} from '../utils/constants.js';

const noteSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    clientId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    url: {
      type: String,
      required: true,
      index: true,
      maxlength: 2048,
    },
    pageTitle: {
      type: String,
      default: '',
      maxlength: 300,
    },
    selectedText: {
      type: String,
      default: '',
      maxlength: 5000,
    },
    prefix: {
      type: String,
      default: '',
      maxlength: 200,
    },
    suffix: {
      type: String,
      default: '',
      maxlength: 200,
    },
    content: {
      type: mongoose.Schema.Types.Mixed,
      default: createEmptyTipTapDoc,
    },
    plainText: {
      type: String,
      default: '',
      maxlength: 20000,
    },
    drawing: {
      type: mongoose.Schema.Types.Mixed,
      default: createEmptyDrawing,
    },
    backgroundColor: {
      type: String,
      default: DEFAULT_BACKGROUND_COLOR,
    },
    position: {
      type: new mongoose.Schema(
        {
          x: { type: Number, required: true },
          y: { type: Number, required: true },
        },
        { _id: false }
      ),
      default: null,
    },
    size: {
      type: new mongoose.Schema(
        {
          width: { type: Number, default: DEFAULT_NOTE_SIZE.width },
          height: { type: Number, default: DEFAULT_NOTE_SIZE.height },
        },
        { _id: false }
      ),
      default: () => ({ ...DEFAULT_NOTE_SIZE }),
    },
  },
  { timestamps: true }
);

// Prevent duplicate notes if a create request is retried with the same clientId.
noteSchema.index({ userId: 1, clientId: 1 }, { unique: true });

export const Note = mongoose.model('Note', noteSchema);
