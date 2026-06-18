import React from "react";

const Page = () => {
  return (
    <main className="root-container flex min-h-screen flex-col items-center justify-center">
      <h1 className="font-harmony-os text-5xl font-bold tracking-wide text-light-100">
        操作太快了，请稍后再试
      </h1>
      <p className="mt-3 max-w-xl text-center text-light-400">
        您的请求过于频繁，系统已暂时限制访问。请稍等片刻后再试。
      </p>
    </main>
  );
};
export default Page;
