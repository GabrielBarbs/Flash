import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import ClientApp from "./ClientApp";
import "./styles.css";
import "./client.css";

const isInternal = window.location.pathname.startsWith("/interno");

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {isInternal ? <App /> : <ClientApp />}
  </React.StrictMode>
);
