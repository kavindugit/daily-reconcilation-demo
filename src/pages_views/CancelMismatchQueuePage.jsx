'use client';

import React, { useContext } from 'react';
import { AuthContext } from '../context/AuthContext';
import CancelMismatchQueue from '../components/CancelMismatchQueue';

const CancelMismatchQueuePage = () => {
  const { user } = useContext(AuthContext);

  return (
    <div className="wrap pb-16 pt-7 md:pt-10">
      <CancelMismatchQueue reviewerUsername={user || 'accountant@demo'} />
    </div>
  );
};

export default CancelMismatchQueuePage;
