import { memo } from "react";
import "./officeRoom.css";

export const RoomInterior = memo(function RoomInterior({
  open,
  brewing,
}: {
  open: boolean;
  brewing: boolean;
}) {
  return (
    <div className="interior" aria-hidden="true">
      <i className="studio-entry" data-open={open} />
      <i className="studio-brew" data-brewing={brewing} />
    </div>
  );
});
