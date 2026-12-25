import { useCallback } from "react";
import { useDispatch } from "react-redux";
import { useNavigate } from "react-router-dom";
import { setRoomId, setRoomKey, setRoomLimit, setUsername } from "../store/editorSlice";
import { Invite, buildInvitePath } from "../lib/inviteLink";

/** Remembers the room and opens it. Replaces the address, which drops an old ?username=. */
export function useEnterRoom() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  return useCallback(
    (invite: Invite, username: string, limit: number) => {
      dispatch(setUsername(username));
      dispatch(setRoomKey(invite.key));
      dispatch(setRoomId(invite.roomId));
      dispatch(setRoomLimit(limit));
      navigate(buildInvitePath(invite.roomId, invite.key), { replace: true });
    },
    [dispatch, navigate]
  );
}
