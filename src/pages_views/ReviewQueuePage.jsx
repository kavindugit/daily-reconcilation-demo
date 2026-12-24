'use client';

import React, { useContext } from 'react';
import { AuthContext } from '../context/AuthContext';
import HandwritingReviewQueue from '../components/HandwritingReviewQueue';

const ReviewQueuePage = () => {
  const { user } = useContext(AuthContext);

  return (
    <div className="wrap pb-16 pt-7 md:pt-10">
      <HandwritingReviewQueue reviewerUsername={user || 'accountant@demo'} />
    </div>
  );
};

export default ReviewQueuePage;
