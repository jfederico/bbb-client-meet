/**
 * Every GraphQL operation this client sends, written against the client contract
 * (bbb-client-contract: schema/, mutations/, transport/). Arguments follow the contract's
 * mutation catalogue (`validatedInput`), which records what the handlers require even where
 * Hasura's declaration is narrower (cameraBroadcastStart's contentType, userJoinMeeting's
 * clientIsMobile, userSetConnectionAlive's serverRequestId).
 */

// transport/session.md §3.1: subscribe to user_current under this name before joining.
export const USER_CURRENT = `subscription userCurrentSubscription {
  user_current {
    userId name role isModerator presenter joined authToken guestStatus
    joinErrorCode joinErrorMessage ejected ejectReason loggedOut raiseHand
    livekitRooms { roomName purpose token }
    voice { joined muted talking listenOnly }
    meeting { ended endedReasonCode }
  }
}`;

export const JOIN = `mutation MeetUserJoin($authToken: String!, $clientType: String!, $clientIsMobile: Boolean!) {
  userJoinMeeting(authToken: $authToken, clientType: $clientType, clientIsMobile: $clientIsMobile)
}`;

export const LEAVE = `mutation MeetUserLeave { userLeaveMeeting }`;

// transport/session.md §3.2
export const ALIVE = `mutation MeetAlive($serverRequestId: String!, $clientSessionUUID: String!, $networkRttInMs: Float!) {
  userSetConnectionAlive(serverRequestId: $serverRequestId, clientSessionUUID: $clientSessionUUID, networkRttInMs: $networkRttInMs)
}`;

export const CLIENT_SETTINGS = `query MeetClientSettings { meeting_clientSettings { clientSettingsJson } }`;

export const MEETING = `subscription MeetMeeting {
  meeting { meetingId name createdTime durationInSeconds ended endedReasonCode disabledFeatures }
}`;

export const USERS = `subscription MeetUsers {
  user {
    userId name role isModerator presenter raiseHand raiseHandTime reactionEmoji color
    currentlyInMeeting loggedOut bot clientType
    voice { joined muted talking listenOnly }
  }
}`;

export const CAMERAS = `subscription MeetCameras { user_camera { streamId userId contentType } }`;

export const CHAT = `subscription MeetChat {
  chat_message_public { messageId senderId senderName message messageType createdAt }
}`;

export const PUBLIC_CHAT_ID = 'MAIN-PUBLIC-GROUP-CHAT';

export const SEND_CHAT = `mutation MeetSendChat($chatId: String!, $chatMessageInMarkdownFormat: String!) {
  chatSendMessage(chatId: $chatId, chatMessageInMarkdownFormat: $chatMessageInMarkdownFormat)
}`;

// userId is optional in the catalogue, but the handler uses input.userId whenever the caller is a
// moderator or presenter, so omitting it makes their own raise a silent no-op. Always send it.
export const SET_RAISE_HAND = `mutation MeetRaiseHand($userId: String!, $raiseHand: Boolean!) {
  userSetRaiseHand(userId: $userId, raiseHand: $raiseHand)
}`;

export const SET_REACTION = `mutation MeetReaction($reactionEmoji: String!) { userSetReactionEmoji(reactionEmoji: $reactionEmoji) }`;

export const SET_MUTED = `mutation MeetSetMuted($userId: String, $muted: Boolean!) { userSetMuted(userId: $userId, muted: $muted) }`;

export const SET_TALKING = `mutation MeetSetTalking($talking: Boolean!) { userSetTalking(talking: $talking) }`;

export const CAMERA_START = `mutation MeetCameraStart($stream: String!, $contentType: String!) {
  cameraBroadcastStart(stream: $stream, contentType: $contentType)
}`;

export const CAMERA_STOP = `mutation MeetCameraStop($stream: String!) { cameraBroadcastStop(stream: $stream) }`;

// ---- result shapes (the fields selected above) ----------------------------

export interface Voice {
  joined: boolean | null;
  muted: boolean | null;
  talking: boolean | null;
  listenOnly: boolean | null;
}

export interface LiveKitRoomRow {
  roomName: string | null;
  purpose: string | null;
  token: string | null;
}

export interface CurrentUser {
  userId: string;
  name: string | null;
  role: string | null;
  isModerator: boolean;
  presenter: boolean | null;
  joined: boolean | null;
  authToken: string | null;
  guestStatus: string | null;
  joinErrorCode: string | null;
  joinErrorMessage: string | null;
  ejected: boolean | null;
  ejectReason: string | null;
  loggedOut: boolean | null;
  raiseHand: boolean | null;
  livekitRooms: LiveKitRoomRow[];
  voice: Voice | null;
  /** Readable before joining, unlike the meeting subscription: tells an ended meeting apart. */
  meeting: { ended: boolean | null; endedReasonCode: string | null } | null;
}

export interface MeetingRow {
  meetingId: string;
  name: string | null;
  createdTime: number | null;
  durationInSeconds: number | null;
  ended: boolean | null;
  endedReasonCode: string | null;
  disabledFeatures: string[] | null;
}

export interface UserRow {
  userId: string;
  name: string | null;
  role: string | null;
  isModerator: boolean;
  presenter: boolean | null;
  raiseHand: boolean | null;
  raiseHandTime: string | null;
  reactionEmoji: string | null;
  color: string | null;
  currentlyInMeeting: boolean | null;
  loggedOut: boolean | null;
  bot: boolean | null;
  clientType: string | null;
  voice: Voice | null;
}

export interface CameraRow {
  streamId: string;
  userId: string;
  contentType: string | null;
}

export interface ChatRow {
  messageId: string;
  senderId: string;
  senderName: string | null;
  message: string | null;
  messageType: string | null;
  createdAt: string | null;
}
