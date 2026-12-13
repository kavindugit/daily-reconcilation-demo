'use client';

import React, { useContext } from 'react';
import { AuthContext } from '../context/AuthContext';
import HandwritingReviewQueue from '../components/HandwritingReviewQueue';

const ReviewQueuePage = () => {
  const { user } = useContext(AuthContext);

  return (
    <div className="min-h-[calc(100vh-128px)] bg-slate-50 px-4 md:px-6 lg:px-8 py-6 flex flex-col">
      <div className="flex-1 min-h-0 max-w-[1440px] w-full mx-auto">
        <HandwritingReviewQueue reviewerUsername={user || 'accountant@demo'} />
      </div>
    </div>
  );
};

export default ReviewQueuePage;
