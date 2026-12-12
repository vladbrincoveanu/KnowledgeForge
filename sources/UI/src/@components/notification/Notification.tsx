import React from "react";
import "./Notification.scss";

interface NotificationProps {
  message: string;
  type: "success" | "error" | "info";
  onClose: () => void;
}

const Notification: React.FC<NotificationProps> = ({
  message,
  type,
  onClose,
}) => {
  return (
    <div role="status" className={`notification ${type}`}>
      <p>{message}</p>
      <button aria-label="Close notification" onClick={onClose}>
        &times;
      </button>
    </div>
  );
};

export default Notification;
