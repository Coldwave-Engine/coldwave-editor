/**
 * The game stage's parts that read what they show themselves, handed nothing that changes but
 * what they draw from. The stage draws again whenever the picked thing's outline moves (an
 * Inspector edit, a drag): made so, each of these draws again only when its own reads or what
 * it is handed changed, not each time the stage does.
 */
import { memo } from "react";
import { CompareGhosts as compareGhosts } from "./CompareGhosts";
import { CopiesSeen as copiesSeen } from "./CopiesSeen";
import { GameSurround as gameSurround } from "./DepthRoom";
import { EditsLine as editsLine } from "./EditsLine";
import { Eye as eye } from "./Eye";
import { HandsOnPicture as handsOnPicture } from "./HandsOnPicture";
import { KeptSteps as keptSteps, TriesSeen as triesSeen } from "./make/TriesSeen";
import { NotesOnPicture as notesOnPicture } from "./NotesOnPicture";
import { PathAheadOnPicture as pathAheadOnPicture } from "./PathAheadView";
import { PictureAxes as pictureAxes } from "./PictureAxes";
import { PictureBodies as pictureBodies } from "./PictureBodies";
import { PictureCamera as pictureCamera } from "./PictureCamera";
import { PictureCars as pictureCars } from "./PictureCars";
import { PictureEye as pictureEye } from "./PictureEye";
import { placed } from "./placeNames";
import { PictureGrid as pictureGrid, SnapGuide as snapGuide } from "./PictureGrid";
import { PictureInterface as pictureInterface } from "./PictureInterface";
import { PictureRings as pictureRings } from "./PictureRings";
import { PictureSizes as pictureSizes } from "./PictureSizes";
import { PictureSolids as pictureSolids } from "./PictureSolids";
import { ToolStrip as toolStrip, ZoomCorner as zoomCorner } from "./PictureTools";
import { PixelCard as pixelCard } from "./PixelCard";
import { RecordingTag as recordingTag } from "./RecordRun";
import { TestCard as testCard } from "./TestCard";
import { TrialTag as trialTag } from "./BeforeAfter";

export const CompareGhosts = memo(compareGhosts);
export const CopiesSeen = memo(copiesSeen);
export const GameSurround = memo(gameSurround);
export const EditsLine = memo(editsLine);
export const Eye = memo(eye);
export const HandsOnPicture = memo(handsOnPicture);
export const KeptSteps = memo(keptSteps);
export const TriesSeen = memo(triesSeen);
export const NotesOnPicture = memo(notesOnPicture);
export const PathAheadOnPicture = memo(pathAheadOnPicture);
export const PictureAxes = memo(pictureAxes);
export const PictureBodies = memo(pictureBodies);
export const PictureCamera = memo(pictureCamera);
export const PictureCars = memo(pictureCars);
export const PictureEye = memo(pictureEye);
export const PictureGrid = memo(pictureGrid);
export const SnapGuide = memo(snapGuide);
export const PictureInterface = memo(pictureInterface);
export const PictureRings = memo(pictureRings);
export const PictureSizes = memo(pictureSizes);
export const PictureSolids = memo(pictureSolids);
export const ToolStrip = memo(toolStrip);
export const ZoomCorner = memo(zoomCorner);
export const PixelCard = memo(pixelCard);
export const RecordingTag = memo(recordingTag);
export const TestCard = memo(testCard);
export const TrialTag = memo(trialTag);

// Labels the count names these parts by in a production build (placeNames.ts).
placed({ PictureCamera, PictureEye });
